//! Inverse route construction and independent rival trails.
use super::*;

#[derive(Clone)]
pub(super) struct Route {
    pub(super) path: [usize; 11],
    pub(super) dir: [usize; 10],
    pub(super) cross: i32,
    pub(super) span: i32,
    pub(super) bounce: i32,
}
impl Route {
    // Draw the turns before placing anything. On a reversal A -> B -> C
    // the return cannot reach or pass A (there would be a shortcut).
    // Anchor A on a ledge that rejects the return, leaving C one cell
    // beside it. The finish cannot be C because it would stop the outbound
    // slide. Foils instead require a same-direction continuation.
    pub(super) fn draw(rng: &mut ChaCha8Rng, foil: bool) -> Option<Board> {
        let mut path = [cell(rng); 11];
        let mut reverse = [false; 10];
        for _ in 0..if foil { 0 } else { 1 + roll(rng, 3) } {
            let i = roll(rng, 7) as usize + 2;
            if !reverse[i - 1] && !reverse[i + 1] {
                reverse[i] = true;
            }
        }
        let mut horizontal = roll(rng, 2) == 1;
        for i in 0..10 {
            if !reverse[i] && (i == 0 || reverse[i - 1] || roll(rng, 9) != 0) {
                horizontal = !horizontal;
            }
            let stride = if horizontal { 1 } else { W };
            let p = path[i];
            let a = if horizontal { p % W } else { p / W };
            let b = if reverse[i] {
                let prev = if horizontal {
                    path[i - 1] % W
                } else {
                    path[i - 1] / W
                };
                if a > prev + 1 {
                    prev + 1
                } else if a + 1 < prev {
                    prev - 1
                } else {
                    return None;
                }
            } else {
                let n = 1 + roll(rng, 12) as usize;
                n + (n >= a) as usize
            };
            let q = p + b * stride - a * stride;
            if i > 0 && !reverse[i] && direction(p, q) == (direction(path[i - 1], p) ^ 1) {
                return None;
            }
            if path[..=i].contains(&q) {
                return None;
            }
            path[i + 1] = q;
        }
        let route = Self::new(path);
        if !route.matches(foil) || route.span < 34 {
            return None;
        }
        let mut board = Board {
            tiles: Board::background(rng),
            start: path[0],
            goal: path[10],
        };
        let t = &mut board.tiles;
        t[path[0]] = 2;
        t[path[10]] = 3;
        // Pin every ray interior to ice. An ordinary stop can be a
        // floor/ledge or ice supported by a blocker beyond it. A stop
        // crossed by another ray must take the latter form.
        let mut used = [false; N];
        for &p in &path {
            used[p] = true;
        }
        for i in 1..10 {
            t[path[i]] = if (i < 9 && reverse[i + 1]) || roll(rng, 3) == 0 {
                DIRS[route.dir[i - 1]].1
            } else {
                0
            };
        }
        for i in 0..10 {
            let step = DIRS[route.dir[i]].0;
            let mut p = path[i].wrapping_add_signed(step);
            while p != path[i + 1] {
                if t[p] == 2 || t[p] == 3 {
                    return None;
                }
                t[p] = 4;
                used[p] = true;
                p = p.wrapping_add_signed(step);
            }
        }
        for i in 1..10 {
            let p = path[i];
            let (step, ledge) = DIRS[route.dir[i - 1]];
            let q = p.wrapping_add_signed(step);
            let returning = reverse[i - 1];
            let anchor = i < 9 && reverse[i + 1];
            if returning || (!used[q] && (t[p] == 4 || (roll(rng, 3) != 0 && !anchor))) {
                t[p] = 4;
                if t[q] < 5 || t[q] == ledge {
                    if used[q] {
                        return None;
                    }
                    t[q] = 1;
                }
                used[q] = true;
            }
            if t[p] == 4 && t[q] != 1 && (t[q] < 5 || t[q] == ledge) {
                return None;
            }
        }
        if !(0..10).all(|i| {
            let (step, ledge) = DIRS[route.dir[i]];
            board.slide(path[i], step, ledge) == path[i + 1]
        }) {
            return None;
        }
        Some(board)
    }

    pub(super) fn ledge_score(&self, b: &Board) -> i32 {
        let mut brakes = 0;
        for i in 1..9 {
            let p = self.path[i];
            if b.tiles[p] == 4 && b.tiles[p.wrapping_add_signed(DIRS[self.dir[i - 1]].0)] >= 5 {
                brakes += 1;
            }
        }
        brakes.min(5) * 53
    }

    pub(super) fn matches(&self, foil: bool) -> bool {
        self.cross >= 3
            && if foil {
                self.bounce == 0 && self.dir.windows(2).any(|w| w[0] == w[1])
            } else {
                self.bounce > 0
            }
    }

    pub(super) fn new(path: [usize; 11]) -> Self {
        let dir = std::array::from_fn(|i| direction(path[i], path[i + 1]));
        let mut cross = 0;
        let mut span = 0;
        let mut bounce = 0;
        let mut seen = [0u8; N];
        for i in 0..10 {
            if i > 0 && dir[i] == (dir[i - 1] ^ 1) {
                bounce += 1;
            }
            let step = DIRS[dir[i]].0;
            let mut p = path[i].wrapping_add_signed(step);
            span += dist(path[i], path[i + 1]);
            while p != path[i + 1] {
                let mask = 1 << (dir[i] / 2);
                if seen[p] != 0 && seen[p] & mask == 0 {
                    cross += 1;
                }
                seen[p] |= mask;
                p = p.wrapping_add_signed(step);
            }
        }
        Self {
            path,
            dir,
            cross,
            span,
            bounce,
        }
    }
}

// An edit away from the eleven-move paths often leaves the entire
// rival search unchanged. Compare the actual outgoing edges of every
// visited stop, including previously empty branches. With the same root
// this proves equality by induction on depth, without a hash collision.
pub(super) struct RivalCache {
    nodes: Vec<(usize, u8, [u8; 4])>,
    score: i32,
}

impl RivalCache {
    pub(super) fn new() -> Self {
        Self {
            nodes: Vec::new(),
            score: 0,
        }
    }

    fn edges(g: &Graph, p: usize, depth: u8) -> [u8; 4] {
        g.moves(p).map(|q| {
            if rival_edge(g, p, q, depth) {
                q as u8
            } else {
                0
            }
        })
    }

    pub(super) fn score(&mut self, g: &Graph, b: &Board) -> i32 {
        if self.nodes.first().is_some_and(|n| n.0 == b.start)
            && self
                .nodes
                .iter()
                .all(|&(p, d, edges)| Self::edges(g, p, d) == edges)
        {
            return self.score;
        }
        self.nodes.clear();
        let mut seen = [false; N];
        self.nodes.push((b.start, 0, Self::edges(g, b.start, 0)));
        let mut i = 0;
        while i < self.nodes.len() {
            let (_, d, edges) = self.nodes[i];
            i += 1;
            if d == 10 {
                break;
            }
            for q in edges {
                let p = q as usize;
                if p != 0 && !seen[p] {
                    seen[p] = true;
                    self.nodes.push((p, d + 1, Self::edges(g, p, d + 1)));
                }
            }
        }
        let m = Rivals::collect(g, b);
        self.score = m.score() + 1120 * i32::from(m.diverse());
        self.score
    }
}

fn rival_edge(g: &Graph, p: usize, q: usize, depth: u8) -> bool {
    q != p && g.to[q] == 10 - depth && (depth == 10 || g.from[q] == depth + 1)
}

#[derive(Default)]
pub(super) struct Rivals {
    // Rows are initial directions, columns final directions. Index k
    // requires a reversal and at least k+1 distinct ice intersections.
    pub(super) pairs: [u16; 3],
    pub(super) count: [i32; 3],
    brakes: [u64; 4],
    pub(super) total: [i32; 16],
}
impl Rivals {
    // At every intermediate stop on a rival, f + g is exactly 11.
    // A smaller sum puts it on the unique ten. Follow successive layers
    // of this DAG and allow the shared goal only on move eleven. Count
    // each perpendicular interior intersection once, even on a return.
    fn visit(
        &mut self,
        g: &Graph,
        p: usize,
        depth: u8,
        arm: usize,
        prev: usize,
        trails: [[u64; 4]; 2],
        cross: i32,
        bounce: Option<usize>,
    ) {
        for (dir, q) in g.moves(p).into_iter().enumerate() {
            if !rival_edge(g, p, q, depth) {
                continue;
            }
            let mut seen = trails;
            let mut n = cross;
            let step = DIRS[dir].0;
            let mut a = p.wrapping_add_signed(step);
            // All crossing thresholds saturate at three, including
            // those on every continuation of this prefix.
            while n < 3 && a != q {
                let bit = 1u64 << (a % 64);
                let j = a / 64;
                if seen[dir / 2][j] & bit == 0 && seen[1 - dir / 2][j] & bit != 0 {
                    n += 1;
                }
                seen[dir / 2][j] |= bit;
                a = a.wrapping_add_signed(step);
            }
            let rebound = if dir == (prev ^ 1) { Some(q) } else { bounce };
            if depth < 10 {
                self.visit(
                    g,
                    q,
                    depth + 1,
                    if depth == 0 { dir } else { arm },
                    dir,
                    seen,
                    n,
                    rebound,
                );
            } else {
                self.total[arm * 4 + dir] += 1;
                let Some(landing) = rebound else { continue };
                for k in 0..n.min(3) as usize {
                    self.pairs[k] |= 1 << (arm * 4 + dir);
                    self.count[k] += 1;
                }
                if n >= 2 {
                    self.brakes[landing / 64] |= 1 << (landing % 64);
                }
            }
        }
    }

    pub(super) fn collect(g: &Graph, b: &Board) -> Self {
        let mut m = Self::default();
        m.visit(g, b.start, 0, 0, 4, [[0; 4]; 2], 0, None);
        m
    }
    pub(super) fn diverse(&self) -> bool {
        let pairs = self.pairs[2];
        let starts = (0..4).filter(|j| pairs & (15 << (4 * j)) != 0).count();
        let finishes = (0..4).filter(|j| pairs & (0x1111 << j) != 0).count();
        self.total.iter().sum::<i32>() >= 40 && self.count[2] >= 5 && starts >= 2 && finishes >= 2
    }

    pub(super) fn score(&self) -> i32 {
        let m = self;
        let [a, b, c] = m.pairs.map(|n| n.count_ones() as i32);
        let [x, y, z] = m.count;
        let mut value = 0;
        for &n in &self.total {
            value += i32::from(n > 0) * 81 + n.min(5) * 12;
        }
        value += self.total.iter().sum::<i32>().min(85) * 5;
        let arms = |mask: u16| (0..4).filter(|j| mask & (15 << (4 * j)) != 0).count() as i32;
        let ends = |mask: u16| (0..4).filter(|j| mask & (0x1111 << j) != 0).count() as i32;
        value += arms(m.pairs[1]) * 120 + ends(m.pairs[1]) * 85;
        value += arms(m.pairs[2]) * 325 + ends(m.pairs[2]) * 282;
        value
            + a.min(9) * 38
            + b.min(8) * 112
            + c.min(7) * 215
            + x.min(40) * 5
            + y.min(30) * 17
            + z.min(18) * 60
            + m.brakes
                .iter()
                .map(|w| w.count_ones() as i32)
                .sum::<i32>()
                .min(5)
                * 115
    }
}
