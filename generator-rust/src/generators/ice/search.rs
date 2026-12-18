//! Build the ten-move daily from a crossing itinerary, then grow rival
//! itineraries around it. A graph node is a stop. Traces (in route.rs)
//! also remember the intervening ice. Selection uses only integers.
mod planners;
mod route;
use super::{
    calculate_psychology_score, find_optimal_path, index_to_pos, puzzle_data, Arc, AtomicBool,
    GenerationConfig, PuzzleData, TileType,
};
use log::info;
use rand::{RngCore, SeedableRng};
use rand_chacha::ChaCha8Rng;
#[cfg(not(target_arch = "wasm32"))]
use rayon::prelude::*;
use route::{RivalCache, Rivals, Route};

const W: usize = 15;
const N: usize = W * W;
const MOVES: u8 = 10;
const INF: u8 = 255;
const RESTARTS: usize = 84;
const POLISH: usize = 36;
// Stop at the first qualifying wave. This guard bounds work even if a
// particular stream repeatedly fails. Scheduling never affects the limit.
const MAX_WAVES: usize = 64;
// Reserve a separate range in the final ranking for layouts passing
// the structural checks. This is a search budget switch, never seconds.
const QUALIFIED: i32 = 1_000_000;

#[derive(Clone, Copy, PartialEq)]
enum Phase {
    Populate,
    Distract,
    Test,
}
const DIRS: [(isize, u8); 4] = [(-15, 6), (15, 5), (-1, 7), (1, 8)];

#[derive(Clone)]
struct Board {
    tiles: [u8; N],
    start: usize,
    goal: usize,
}

fn roll(rng: &mut ChaCha8Rng, n: u32) -> u32 {
    ((rng.next_u32() as u64 * n as u64) >> 32) as u32
}

fn cell(rng: &mut ChaCha8Rng) -> usize {
    let v = roll(rng, 169) as usize;
    W + 1 + v % 13 + W * (v / 13)
}

fn tile(rng: &mut ChaCha8Rng) -> u8 {
    match roll(rng, 100) {
        0..=15 => 1,
        16..=24 => 0,
        25..=32 => 5 + roll(rng, 4) as u8,
        _ => 4,
    }
}

// A mutation touches at most four pairs, including moved endpoints.
#[derive(Default)]
struct Edits {
    cells: [usize; 8],
    len: usize,
}

impl Edits {
    fn record(&mut self, p: usize) {
        self.cells[self.len] = p;
        self.len += 1;
    }
}

impl Board {
    fn background(rng: &mut ChaCha8Rng) -> [u8; N] {
        let mut tiles = [1; N];
        for y in 1..14 {
            for x in 1..14 {
                tiles[y * W + x] = tile(rng);
            }
        }
        tiles
    }

    #[cfg(test)]
    fn random(rng: &mut ChaCha8Rng) -> Self {
        let mut tiles = Self::background(rng);
        let start = cell(rng);
        let mut goal = cell(rng);
        if goal == start {
            goal = if start % W == 1 { start + 1 } else { start - 1 };
        }
        tiles[start] = 2;
        tiles[goal] = 3;
        Self { tiles, start, goal }
    }

    fn mutate(&mut self, rng: &mut ChaCha8Rng) -> Edits {
        let mut changed = Edits::default();
        let edits = match roll(rng, 10) {
            0 => 4,
            1..=3 => 2,
            _ => 1,
        };
        for _ in 0..edits {
            let p = cell(rng);
            if p == self.start || p == self.goal {
                continue;
            }
            changed.record(p);
            match roll(rng, 32) {
                0 => {
                    changed.record(self.start);
                    self.tiles.swap(self.start, p);
                    self.start = p;
                }
                1 => {
                    changed.record(self.goal);
                    self.tiles.swap(self.goal, p);
                    self.goal = p;
                }
                2..=9 => {
                    let q = cell(rng);
                    if q != self.start && q != self.goal {
                        changed.record(q);
                        self.tiles.swap(p, q);
                    }
                }
                _ => {
                    let t = tile(rng);
                    self.tiles[p] = if self.tiles[p] == t {
                        if t == 4 {
                            tile(rng)
                        } else {
                            4
                        }
                    } else {
                        t
                    };
                }
            }
        }
        changed
    }

    // Hot loop equivalent of simulate_move for the fixed wall-bordered board.
    // Each allowed ledge stops the slide. Blocked input returns the origin.
    fn slide(&self, mut p: usize, delta: isize, ledge: u8) -> usize {
        loop {
            let q = p.wrapping_add_signed(delta);
            match self.tiles[q] {
                1 => return p,
                4 => p = q,
                t if t >= 5 && t != ledge => return p,
                _ => return q,
            }
        }
    }

    fn moves(&self, p: usize) -> [usize; 4] {
        DIRS.map(|(step, ledge)| self.slide(p, step, ledge))
    }

    // Optimistic visual lower bound: imagine being able to brake anywhere
    // on ice. In reverse, the entry constraint applies to the tile we leave.
    fn braking(&self, from_start: bool) -> [u8; N] {
        let root = if from_start { self.start } else { self.goal };
        let mut distance = [INF; N];
        let mut queue = [0; N];
        queue[0] = root;
        distance[root] = 0;
        let (mut head, mut tail) = (0, 1);
        while head < tail {
            let p = queue[head];
            head += 1;
            let next_depth = distance[p] + 1;
            for (delta, ledge) in DIRS {
                if !from_start && self.tiles[p] >= 5 && self.tiles[p] != ledge {
                    continue;
                }
                let step = if from_start { delta } else { -delta };
                let mut q = p.wrapping_add_signed(step);
                loop {
                    let t = self.tiles[q];
                    if t == 1 || (from_start && t >= 5 && t != ledge) {
                        break;
                    }
                    // An earlier layer will already extend this same
                    // ray from q by next_depth, including in reverse.
                    if distance[q] < next_depth {
                        break;
                    }
                    if distance[q] == INF {
                        distance[q] = next_depth;
                        queue[tail] = q;
                        tail += 1;
                    }
                    if t != 4 {
                        break;
                    }
                    q = q.wrapping_add_signed(step);
                }
            }
        }
        distance
    }

    fn expand(&self) -> Vec<Vec<TileType>> {
        self.tiles
            .chunks(W)
            .map(|row| row.iter().map(|&t| TileType::from_u8(t).unwrap()).collect())
            .collect()
    }
}

#[derive(Default, Copy, Clone)]
struct Incoming {
    // At most the 12 other squares on each axis.
    sources: [u8; 24],
    count: u8,
}

impl Incoming {
    fn iter(&self) -> impl Iterator<Item = usize> + '_ {
        self.sources[..self.count as usize]
            .iter()
            .map(|&v| v as usize)
    }
}

struct Graph {
    from: [u8; N],
    to: [u8; N],
    next: [[u8; 4]; N],
    prev: [Incoming; N],
    stops: [u8; N],
    len: usize,
    backward: [u8; N],
    bridge: Option<(usize, usize)>,
}

impl Graph {
    fn moves(&self, p: usize) -> [usize; 4] {
        self.next[p].map(usize::from)
    }

    fn empty() -> Self {
        Self {
            from: [INF; N],
            to: [INF; N],
            next: [[0; 4]; N],
            prev: [Incoming::default(); N],
            stops: [0; N],
            backward: [0; N],
            bridge: None,
            len: 0,
        }
    }

    fn build(b: &Board) -> Option<Self> {
        let mut graph = Self::empty();
        graph.rebuild(b, None)?;
        Some(graph)
    }

    // A changed slide must encounter a first edited square. In the new
    // board, every square strictly between that edit and the origin is
    // still ice. Walk back to (and include) the first non-ice origin.
    // Newly reachable stops get all four moves computed during BFS.
    fn update_moves(&mut self, old: &Graph, b: &Board, edits: &Edits) -> bool {
        self.next = old.next;
        let mut changed = false;
        self.bridge = None;
        for &cell in &edits.cells[..edits.len] {
            for (i, (step, ledge)) in DIRS.into_iter().enumerate() {
                let mut p = cell;
                loop {
                    p = p.wrapping_add_signed(-step);
                    if old.from[p] != INF {
                        let q = b.slide(p, step, ledge);
                        if q != old.next[p][i] as usize {
                            changed = true;
                            if old.from[p] as usize + (old.to[q] as usize) < 10 {
                                self.bridge = Some((p, q));
                            }
                        }
                        self.next[p][i] = q as u8;
                    }
                    if b.tiles[p] != 4 {
                        break;
                    }
                }
            }
        }
        changed
    }

    // A new edge may close a shortcut. Only reject after verifying a
    // complete witness in the edited board, including the old optimal
    // route in the case of a tie. A failed witness falls back to BFS.
    fn shortcut_witness(&self, old: &Graph, route: &Route) -> bool {
        let Some((mut p, mut q)) = self.bridge else {
            return false;
        };
        if old.from[p] + old.to[q] == 9
            && !(0..10)
                .all(|i| self.next[route.path[i]][route.dir[i]] as usize == route.path[i + 1])
        {
            return false;
        }
        while old.from[p] > 0 {
            let parent = old.prev[p].sources[0] as usize;
            if self.next[parent][direction(parent, p)] as usize != p {
                return false;
            }
            p = parent;
        }
        while old.to[q] > 0 {
            let Some(next) = self
                .moves(q)
                .into_iter()
                .find(|&v| old.to[v] == old.to[q] - 1)
            else {
                return false;
            };
            q = next;
        }
        true
    }

    // BFS records predecessors in nondecreasing distance order.
    // Uniqueness only needs to be checked along the winning chain.
    fn rebuild(&mut self, b: &Board, old: Option<&Graph>) -> Option<()> {
        let graph = self;
        graph.len = 1;
        graph.from.fill(INF);
        graph.prev[b.start].count = 0;
        graph.from[b.start] = 0;
        graph.stops[0] = b.start as u8;

        let mut head = 0;
        while head < graph.len {
            let p = graph.stops[head] as usize;
            head += 1;
            let d = graph.from[p] + 1;
            if d > MOVES && graph.from[b.goal] != MOVES {
                return None;
            }
            if old.is_none_or(|g| g.from[p] == INF) {
                graph.next[p] = b.moves(p).map(|q| q as u8);
            }
            for q in graph.moves(p) {
                if p == q {
                    continue;
                }
                let back = &mut graph.prev[q];
                if graph.from[q] == INF {
                    if q == b.goal && d != MOVES {
                        return None;
                    }
                    back.count = 0;
                    graph.from[q] = d;

                    graph.stops[graph.len] = q as u8;
                    graph.len += 1;
                }
                back.sources[back.count as usize] = p as u8;
                back.count += 1;
            }
        }
        if graph.from[b.goal] != MOVES {
            return None;
        }

        // Only ancestors of the optimal goal can violate uniqueness.
        // Each must have exactly one predecessor in the preceding layer.
        let mut child = b.goal;
        for depth in (0..MOVES).rev() {
            let mut parents = graph.prev[child].iter().filter(|&p| graph.from[p] == depth);
            child = parents.next()?;
            if parents.next().is_some() {
                return None;
            }
        }

        // Include moves out of goal here, just like has_no_stuck_states.
        let queue = &mut graph.backward;
        queue[0] = b.goal as u8;
        graph.to.fill(INF);
        graph.to[b.goal] = 0;
        head = 0;
        let mut tail = 1;
        while head < tail {
            let p = queue[head] as usize;
            head += 1;
            for q in graph.prev[p].iter() {
                if graph.to[q] == INF {
                    graph.to[q] = graph.to[p] + 1;
                    queue[tail] = q as u8;
                    tail += 1;
                }
            }
        }
        (tail == graph.len).then_some(())
    }

    fn path(&self, b: &Board) -> [usize; 11] {
        let mut path = [b.start; 11];
        for i in 0..10 {
            let p = path[i];
            path[i + 1] = self
                .moves(p)
                .into_iter()
                .find(|&q| self.to[q] + 1 == self.to[p])
                .unwrap();
        }
        path
    }
}
fn dist(p: usize, q: usize) -> i32 {
    ((p / W).abs_diff(q / W) + (p % W).abs_diff(q % W)) as i32
}
fn cancelled(flag: Option<&AtomicBool>) -> bool {
    flag.is_some_and(|f| f.load(std::sync::atomic::Ordering::Relaxed))
}

fn direction(p: usize, q: usize) -> usize {
    2 * (p / W == q / W) as usize + (q > p) as usize
}

impl Graph {
    fn rate(
        &self,
        b: &Board,
        r: &Route,
        stage: Phase,
        cache: &mut RivalCache,
        floor: i32,
    ) -> Option<i32> {
        let mut value = 0;
        let mut layer = [[0i32; 12]; 2];
        let mut near = [0i32; 12];
        let mut late = 0;

        let mut forks = [0i32; 2];
        let mut sides = [0i32; 2];

        for &v in &self.stops[..self.len] {
            let p = v as usize;
            let d = self.from[p] as usize;
            let e = self.to[p] as usize;
            // Bucket all longer distances together. The cut only uses
            // layers zero through nine. Non-rivals go into bucket 11.
            layer[0][d.min(11)] += 1;
            layer[1][e.min(11)] += 1;
            let total = d + e;
            late += i32::from(total <= 12);
            near[if total == 11 { d } else { 11 }] += 1;
        }
        near[11] = 0;
        for (i, &p) in r.path.iter().enumerate() {
            if i < 8 {
                let n = self
                    .moves(p)
                    .iter()
                    .filter(|&&q| q != p && self.to[q] == self.to[p])
                    .count() as i32;
                forks[0] += (n > 0) as i32;
                sides[0] += n;
            }
            if i > 2 {
                let n = self.prev[p]
                    .iter()
                    .filter(|&q| self.from[q] == self.from[p])
                    .count() as i32;
                forks[1] += (n > 0) as i32;
                sides[1] += n.min(3);
            }
        }
        for i in 0..2 {
            value += forks[i] * 38 + sides[i] * 15;
            value += layer[i][2].min(9) * 12 + layer[i][3].min(15) * 6;
        }
        // Cheapest split for breadth-first frontiers grown from both ends.
        let mut work = layer[1][..10].iter().sum::<i32>();
        let mut cut = work;
        for i in 0..10 {
            work += layer[0][i] - layer[1][9 - i];
            cut = cut.min(work);
        }
        value += cut * 14 + late * 4;
        for n in near {
            value += n.min(5) * 10 + n * 4;
        }
        // Conceal continuations and reversals among crossing rays. The
        // ceilings prevent optimizing just one feature (e.g. slide length).
        let repeat = r.dir.windows(2).filter(|d| d[0] == d[1]).count() as i32;
        value += r.cross.min(4) * 185
            + r.bounce.min(2) * 225
            + repeat.min(1) * 225
            + (repeat + r.bounce).min(2) * 190
            + r.ledge_score(b)
            + r.span.min(43) * 5;
        value += cache.score(self, b);
        if stage != Phase::Populate {
            let f = b.braking(false);
            let g = b.braking(true);
            // Opportunities to make an irreversible mistake after discarding
            // shortcuts from earlier stops and giving away the last two moves.
            value += self.choices(r, &f).min(720) * 2;
            let directions = [(false, &f), (true, &g)];
            for (back, lb) in directions {
                let detour = self.detours(&r.path, back, lb);
                let worst = *detour.iter().min().unwrap();
                value += worst.min(96) * 10 + detour.iter().map(|x| x.min(&85)).sum::<i32>() * 2;
            }
            // Each remaining beam can only subtract. Even a perfect
            // solver score cannot rescue a board below this bound.
            let bonus = |low: i32| low.min(86) * 16 + low.min(64) * 30;
            let max_work = 6 * 98 * 3 + bonus(98);
            let mut remaining = if stage == Phase::Test {
                2 * max_work
            } else {
                0
            };
            for (back, lb) in directions {
                if value + remaining < floor {
                    return None;
                }
                value -= i32::from(self.beam(&r.path, back, lb, 6, true)) * 380;
                value -= i32::from(self.beam(&r.path, back, lb, 6, false)) * 180;
                if stage == Phase::Test {
                    remaining -= max_work;
                    let mut low = 98;
                    for mode in 0..6 {
                        if value + remaining + bonus(low) + (6 - mode) as i32 * 98 * 3 < floor {
                            return None;
                        }
                        let effort = self.solve_work(&r.path, back, lb, mode, b);
                        value += effort.min(98) * 3;
                        low = low.min(effort);
                    }
                    value += bonus(low);
                    for width in [4, 5, 8] {
                        value -= i32::from(self.beam(&r.path, back, lb, width, true)) * 230;
                    }
                }
            }
        }
        Some(value)
    }
}

// Accept bounded downhill edits early but always retain the best layout.
// Recheck the *actual* solution after each edit, even changes off the trail
// can create shortcuts, a second ten, or an inescapable stop.
fn improve(
    mut board: Board,
    rng: &mut ChaCha8Rng,
    steps: i32,
    heat: i32,
    stage: Phase,
    cancel: Option<&AtomicBool>,
) -> Option<(Board, i32)> {
    let mut current = &mut Graph::build(&board)?;
    let mut trial = &mut Graph::empty();
    let mut route = Route::new(current.path(&board));
    let foil = route.bounce == 0;
    let mut cache = RivalCache::new();
    let mut value = current
        .rate(&board, &route, stage, &mut cache, i32::MIN)
        .unwrap();
    let mut best = (board.clone(), value);
    for i in 0..steps {
        if i % 64 == 0 && cancelled(cancel) {
            return None;
        }
        let mut b = board.clone();
        let edits = b.mutate(rng);
        if b.tiles == board.tiles {
            continue;
        }
        let changed = trial.update_moves(current, &b, &edits)
            || b.start != board.start
            || b.goal != board.goal;
        let allowance = heat * (steps - i) / steps;
        let floor = value - allowance;
        let candidate;
        let score = if changed {
            if b.start == board.start
                && b.goal == board.goal
                && trial.shortcut_witness(current, &route)
            {
                continue;
            }
            if trial.rebuild(&b, Some(current)).is_none() {
                continue;
            }
            let path = trial.path(&b);
            candidate = if path == route.path {
                route.clone()
            } else {
                Route::new(path)
            };
            if !candidate.matches(foil) {
                continue;
            }
            trial.rate(&b, &candidate, stage, &mut cache, floor)
        } else {
            // Same reachable graph and path. The tiles can still affect
            // ledge brakes, optimistic distances and planner rankings.
            candidate = route.clone();
            if stage == Phase::Populate {
                Some(value - route.ledge_score(&board) + route.ledge_score(&b))
            } else {
                current.rate(&b, &route, stage, &mut cache, floor)
            }
        };
        // A bound rejection is still a downhill trial. Consume exactly
        // the same draw as a fully evaluated losing candidate.
        let Some(score) = score else {
            roll(rng, 1 + allowance as u32);
            continue;
        };
        if score >= value || score + roll(rng, 1 + allowance as u32) as i32 > value {
            if changed {
                std::mem::swap(&mut current, &mut trial);
                route = candidate;
            }
            value = score;
            board = b;
            if score > best.1 {
                best = (board.clone(), value);
            }
        }
    }
    Some(best)
}

fn restart(seed: u64, foil: bool, cancel: Option<&AtomicBool>) -> Option<(Board, i32)> {
    let mut rng = ChaCha8Rng::seed_from_u64(seed);
    let mut best = None;
    let stage = Phase::Populate;
    let mut g = Graph::empty();
    let mut cache = RivalCache::new();
    for i in 0..55000 {
        if i % 128 == 0 && cancelled(cancel) {
            return None;
        }
        let Some(b) = Route::draw(&mut rng, foil) else {
            continue;
        };
        if g.rebuild(&b, None).is_none() {
            continue;
        }
        let r = Route::new(g.path(&b));
        let score = g.rate(&b, &r, stage, &mut cache, i32::MIN).unwrap();
        if best.as_ref().is_none_or(|&(_, s)| score > s) {
            best = Some((b, score));
        }
    }
    improve(best?.0, &mut rng, 14800, 195, stage, cancel)
}

#[cfg(target_arch = "wasm32")]
mod workers;

type Candidate = (Board, i32);
const ROUNDS: [(Phase, i32, i32); 3] = [
    (Phase::Populate, 11800, 245),
    (Phase::Distract, 8200, 310),
    (Phase::Test, 3600, 395),
];

// Each independent task owns its random stream. Only the coordinator
// consumes the seed RNG or ranks parents, never a worker.
enum Job {
    Restart(u64, bool),
    Polish(u64, usize, Board),
}

impl Job {
    fn run(self, flag: Option<&AtomicBool>) -> Option<Candidate> {
        match self {
            Self::Restart(stream, foil) => restart(stream, foil, flag),
            Self::Polish(stream, round, board) => {
                let (phase, steps, heat) = ROUNDS[round];
                improve(
                    board,
                    &mut ChaCha8Rng::seed_from_u64(stream),
                    steps,
                    heat,
                    phase,
                    flag,
                )
            }
        }
    }
}

struct Search {
    rng: ChaCha8Rng,
    foil: bool,
    wave: usize,
    round: usize,
    best: Option<Candidate>,
    reserve: Option<Candidate>,
}

impl Search {
    fn new(seed: &str, start_batch: usize) -> Self {
        let hash = seed.bytes().fold(0xcbf29ce484222325u64, |h, c| {
            (h ^ u64::from(c)).wrapping_mul(0x100000001b3)
        });
        let mut rng = ChaCha8Rng::seed_from_u64(hash);
        rng.set_stream(start_batch as u64);
        // Deterministic effort, even across devices with different defaults
        // for the old closeness filter. Keep a valid reserve only for cap exhaustion.
        let foil = roll(&mut rng, 5) == 0;

        Self {
            rng,
            foil,
            wave: 1,
            round: 0,
            best: None,
            reserve: None,
        }
    }

    fn restarts(&mut self) -> Vec<Job> {
        self.round = 0;
        (0..RESTARTS)
            .map(|_| Job::Restart(self.rng.next_u64(), self.foil))
            .collect()
    }

    // Results must be in dispatch order (after filtering failed jobs).
    // Stable parent sort, last tied finalist and first tied wave all matter.
    fn advance(
        &mut self,
        seed: &str,
        mut pool: Vec<Candidate>,
        flag: Option<&AtomicBool>,
    ) -> Result<Option<Vec<Job>>, ()> {
        if cancelled(flag) {
            return Err(());
        }
        if self.round == 0 {
            info!("daily search initialized {}/{RESTARTS}", pool.len());
            if pool.is_empty() {
                let starter = (0..16)
                    .find_map(|_| restart(self.rng.next_u64(), self.foil, flag))
                    .ok_or(())?;
                pool.push(starter);
            }
        }
        if pool.is_empty() {
            return Err(());
        }
        if self.round < ROUNDS.len() {
            pool.sort_by_key(|v| std::cmp::Reverse(v.1));
            let parents = if self.round == 0 {
                pool.len().min(22)
            } else {
                pool.len()
            };
            let jobs = (0..POLISH)
                .map(|i| Job::Polish(self.rng.next_u64(), self.round, pool[i % parents].0.clone()))
                .collect();
            self.round += 1;
            return Ok(Some(jobs));
        }
        let (board, score) = judge_pool(pool, flag, &mut self.reserve)?;
        let wave = self.wave;
        info!(
            "[{seed}] search wave {wave}/{MAX_WAVES} qualified={} ranking={}",
            score >= QUALIFIED,
            score % QUALIFIED
        );
        if score >= QUALIFIED || wave == MAX_WAVES {
            let result = if score >= QUALIFIED {
                (board, score)
            } else {
                self.reserve.take().ok_or(())?
            };
            info!(
                "[{seed}] final qualified={} ranking={}",
                result.1 >= QUALIFIED,
                result.1 % QUALIFIED
            );
            self.best = Some(result);
            return Ok(None);
        }
        self.wave += 1;
        Ok(Some(self.restarts()))
    }
}

pub(super) fn generate(
    seed: &str,
    config: &GenerationConfig,
    cancel: Option<Arc<AtomicBool>>,
) -> Result<PuzzleData, ()> {
    let flag = cancel.as_deref();
    let mut search = Search::new(seed, config.start_batch);
    let mut jobs = search.restarts();
    loop {
        let run = |job: Job| job.run(flag);
        #[cfg(not(target_arch = "wasm32"))]
        let pool = if config.parallel {
            jobs.into_par_iter().filter_map(run).collect()
        } else {
            jobs.into_iter().filter_map(run).collect()
        };
        #[cfg(target_arch = "wasm32")]
        let pool = jobs.into_iter().filter_map(run).collect();
        let Some(next) = search.advance(seed, pool, flag)? else {
            break;
        };
        jobs = next;
    }
    finish(search.best.ok_or(())?.0, config.start_batch)
}

fn finish(board: Board, start_batch: usize) -> Result<PuzzleData, ()> {
    // Recover the actual solution with the original movement implementation.
    // Keep legacy diagnostics comparable, outside the selection loop.
    let tiles = board.expand();
    let start = index_to_pos(board.start, W);
    let goal = index_to_pos(board.goal, W);
    let path = find_optimal_path(&tiles, &start, &goal, W, W).unwrap();
    let metrics = calculate_psychology_score(&tiles, &start, &goal, W, W);
    Ok(puzzle_data(
        &tiles,
        start,
        goal,
        path,
        &metrics,
        Some(start_batch),
    ))
}

// Retain an unmodified finalist that clears the old fallback floors.
// Qualification itself still uses the stricter judge in planners.rs.
fn valid_reserve(graph: &Graph, board: &Board) -> bool {
    let rivals = Rivals::collect(graph, board);
    let mut finishes = [false; 4];
    for p in graph.prev[board.goal].iter() {
        if graph.from[p] <= MOVES {
            finishes[direction(p, board.goal)] = true;
        }
    }
    rivals.total.iter().sum::<i32>() >= 40
        && rivals.count[2] >= 2
        && Route::new(graph.path(board)).cross >= 3
        && finishes.into_iter().filter(|v| *v).count() >= 2
}

fn judge_pool(
    pool: Vec<Candidate>,
    flag: Option<&AtomicBool>,
    reserve: &mut Option<Candidate>,
) -> Result<Candidate, ()> {
    let mut passing = 0;
    let result = pool
        .into_iter()
        .map(|(b, s)| {
            let graph = Graph::build(&b).unwrap();
            let value = graph.judge(&b, s);
            if value < QUALIFIED
                && reserve.as_ref().is_none_or(|(_, v)| value > *v)
                && valid_reserve(&graph, &b)
            {
                *reserve = Some((b.clone(), value));
            }
            if value >= QUALIFIED {
                passing += 1;
            }
            (b, value)
        })
        .max_by_key(|v| v.1)
        .ok_or(());
    info!("daily search qualified {passing}/{POLISH} finalists");
    if cancelled(flag) {
        return Err(());
    }
    result
}

#[cfg(test)]
mod tests;
