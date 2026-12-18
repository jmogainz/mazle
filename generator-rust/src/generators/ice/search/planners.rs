//! Secondary checks for easy shortcuts. Only run on surviving designs.
use super::*;

impl Graph {
    // For each search order, mark incorrect branches explored before the
    // solution. Break ties *in the player's favor*. Propagate only along
    // shortest prefixes, so a stop cannot buy credit multiple times. Give
    // the player the last three moves for free. Repeat from the goal.
    pub(super) fn detours(&self, path: &[usize; 11], reverse: bool, lb: &[u8; N]) -> [i32; 8] {
        let (d, other, queue) = if reverse {
            (&self.to, &self.from, &self.backward)
        } else {
            (&self.from, &self.to, &self.stops)
        };
        let route = |i: usize| path[if reverse { 10 - i } else { i }];
        let target = route(10);
        let mut mask = [0u8; N];
        let mut total = [0; 8];
        for &v in &queue[..self.len] {
            let p = v as usize;
            let depth = d[p] as usize;
            if depth > 7 {
                break;
            }
            let live = mask[p];
            if live != 0 {
                // States just one move short are especially hard to refute.
                let weight = if depth + other[p] as usize <= 11 {
                    2
                } else {
                    1
                };
                for (i, count) in total.iter_mut().enumerate() {
                    *count += weight * ((live >> i) & 1) as i32;
                }
            }
            if depth == 7 || (live == 0 && p != route(depth)) {
                continue;
            }
            let q = route(depth + 1);
            let push = |child: usize| {
                if d[child] != d[p] + 1
                    || other[child] > 10
                    || child == q
                    || lb[child] as usize + depth >= 10
                {
                    return;
                }
                if live != 0 {
                    mask[child] |= live;
                } else {
                    let rank = |t| {
                        let a = dist(t, target);
                        let b = dist(p, t);
                        let align = i32::from(t / W == target / W || t % W == target % W);
                        let degree = if reverse {
                            self.prev[t].count as i32
                        } else {
                            self.moves(t).iter().filter(|&&u| u != t).count() as i32
                        };
                        [
                            a,
                            -a,
                            b,
                            -b,
                            a - 6 * align,
                            a - 3 * degree,
                            lb[t] as i32,
                            5 * lb[t] as i32 + a,
                        ]
                    };
                    let left = rank(child);
                    let right = rank(q);
                    for i in 0..8 {
                        mask[child] |= u8::from(left[i] < right[i]) << i;
                    }
                }
            };
            self.each(p, reverse, push);
        }
        total
    }

    // A quick player can plan from either end or both. At selection time,
    // vary ties and the number of stops retained at each depth. The winning
    // stop must survive *every* layer for this attempt to solve the board.
    fn shortcut(
        &self,
        r: &Route,
        side: usize,
        width: usize,
        rng: &mut ChaCha8Rng,
        lb: &[u8; N],
    ) -> bool {
        let mut front = [vec![r.path[0]], vec![r.path[10]]];
        let mut seen = [[false; N]; 2];
        seen[0][r.path[0]] = true;
        seen[1][r.path[10]] = true;
        for step in 0..if side == 2 { 10 } else { 7 } {
            let dir = if side == 2 { step % 2 } else { side };
            let d = if side == 2 { step / 2 + 1 } else { step + 1 };
            let target = if dir == 0 { r.path[d] } else { r.path[10 - d] };
            let mut choices = Vec::new();
            let mut marked = seen[dir];
            for &p in &front[dir] {
                self.each(p, dir == 1, |q| {
                    if marked[q] || (side != 2 && d + lb[q] as usize > 10) {
                        return;
                    }
                    marked[q] = true;
                    let mut best = 100;
                    if side == 2 {
                        for &t in &front[1 - dir] {
                            let gap = dist(q, t) + 3 * i32::from(q / W != t / W && q % W != t % W);
                            best = best.min(gap);
                        }
                    } else {
                        self.each(q, dir == 1, |u| {
                            if !seen[dir][u] {
                                best = best.min(4 * lb[u] as i32 + dist(u, front[1 - dir][0]));
                            }
                        });
                        best += lb[q] as i32;
                    }
                    choices.push((best * 8 + roll(rng, 30) as i32, q));
                });
            }
            choices.sort_unstable();
            front[dir].clear();
            for &(_, q) in choices.iter().take(width) {
                seen[dir][q] = true;
                front[dir].push(q);
            }
            if !seen[dir][target] {
                return false;
            }
        }
        true
    }

    pub(super) fn choices(&self, r: &Route, lb: &[u8; N]) -> i32 {
        let mut ruled_out = [false; N];
        let mut product = 1;
        for (i, &p) in r.path[..8].iter().enumerate() {
            let mut live = 0;
            for q in self.moves(p) {
                if p == q || ruled_out[q] || lb[q] as usize + i + 1 > 10 {
                    continue;
                }
                if self.to[q] > 2 || self.to[q] as usize + i + 1 == 10 {
                    live += 1;
                }
            }
            product *= live;
            ruled_out[p] = true;
            for q in self.moves(p) {
                ruled_out[q] = true;
            }
        }
        product
    }

    pub(super) fn judge(&self, b: &Board, score: i32) -> i32 {
        let r = Route::new(self.path(b));
        let m = Rivals::collect(self, b);
        let mut value = score;
        let mut rng = ChaCha8Rng::seed_from_u64(1827);
        let f = b.braking(false);
        let g = b.braking(true);
        let mut successes = 0;
        let mut easiest = 100;
        for (reverse, lb) in [(false, &f), (true, &g)] {
            for mode in 0..5 {
                easiest = easiest.min(self.solve_work(&r.path, reverse, lb, mode, b));
            }
        }
        value += easiest.min(70) * 36;
        let choices = self.choices(&r, &f);
        value += choices.min(288) * 3;
        for (i, lb) in [&f, &g, &f].into_iter().enumerate() {
            let mut hits = 0;
            for j in 0..12 {
                hits += i32::from(self.shortcut(&r, i, 4 + j % 3, &mut rng, lb));
            }
            value -= hits * 160;
            successes += hits;
        }
        value += m.count[2].min(8) * 115 + m.total.iter().sum::<i32>().min(60) * 16;
        value += (m.pairs[2].count_ones() as i32).min(4) * 190;
        value += r.bounce.min(2) * 125;
        if m.diverse() && successes <= 5 && easiest >= 40 && choices >= 144 {
            value += QUALIFIED;
        }
        value
    }

    fn is_turnaround(&self, q: usize, back: bool) -> bool {
        self.moves(q).iter().enumerate().any(|(i, &p)| {
            if q == p {
                return false;
            }
            let t = self.moves(p)[i ^ 1];
            t != p
                && t != q
                && if back {
                    self.to[t] + 2 == self.to[q]
                } else {
                    self.from[t] == self.from[q] + 2
                }
        })
    }
    // A more expensive cross-check used only during refinement. Try actually
    // solving it depth-first, pruning dominated revisits and giving away the
    // last two moves. Ties at a correct fork favor the winning move.
    pub(super) fn solve_work(
        &self,
        path: &[usize; 11],
        reverse: bool,
        lb: &[u8; N],
        mode: usize,
        b: &Board,
    ) -> i32 {
        let (d, other) = if reverse {
            (&self.to, &self.from)
        } else {
            (&self.from, &self.to)
        };
        let route = |i: usize| path[if reverse { 10 - i } else { i }];
        let target = route(10);
        let mut best = [INF; N];
        let mut stack = [(0u8, 0u8); 24 * 10 + 1];
        stack[0] = (route(0) as u8, 0);
        let mut top = 1;
        let mut count = 0;
        while top > 0 {
            top -= 1;
            let (cell, depth) = stack[top];
            let p = cell as usize;
            if best[p] <= depth {
                continue;
            }
            if other[p] <= 2 {
                if other[p] + depth == 10 {
                    break;
                }
                continue;
            }
            best[p] = depth;
            count += 1;
            // All contributions in rate and judge saturate by 98.
            if count == 98 {
                return count;
            }
            let mut children = [(0i8, 0u8); 24];
            let mut n = 0;
            let add = |q: usize| {
                if best[q] <= depth + 1 || depth as usize + lb[q] as usize >= 10 {
                    return;
                }
                // These leaves never expand, and the losing ones do
                // not update best or the work counter either.
                if other[q] <= 2 && other[q] + depth + 1 != 10 {
                    return;
                }
                let a = dist(q, target);
                let len = dist(p, q);
                let key = match mode {
                    0 => a,
                    1 => -a,
                    2 => len,
                    3 => -len,
                    4 => lb[q] as i32,
                    _ => {
                        a - len
                            - 10 * i32::from(b.tiles[q] >= 5)
                            - 12 * i32::from(depth > 0 && self.is_turnaround(q, reverse))
                    }
                };
                // The 13x13 interior bounds distances by 24. With
                // bonuses, key is in -34..=24, so rank fits an i8.
                let rank = (key * 2
                    - i32::from(d[q] == depth + 1 && q == route(depth as usize + 1)))
                    as i8;
                let mut j = n;
                while j > 0 && children[j - 1].0 < rank {
                    children[j] = children[j - 1];
                    j -= 1;
                }
                children[j] = (rank, q as u8);
                n += 1;
            };
            self.each(p, reverse, add);
            for &(_, q) in &children[..n] {
                stack[top] = (q, depth + 1);
                top += 1;
            }
        }
        count
    }

    // Keep just the first 'width' candidates in the original stable
    // order. Mark the entire layer in a scratch copy, since a discarded
    // candidate can reappear at a later depth but not in this layer.
    pub(super) fn beam(
        &self,
        path: &[usize; 11],
        reverse: bool,
        lb: &[u8; N],
        width: usize,
        look: bool,
    ) -> bool {
        let route = |i: usize| path[if reverse { 10 - i } else { i }];
        let target = route(10);
        let mut frontier = [route(0); 8];
        let mut len = 1;
        let mut seen = [0u8; N];
        seen[route(0)] = 1;
        for depth in 1..=7 {
            let mut marked = seen;
            let mut top = [(i32::MAX, 0); 8];
            let mut count = 0;
            let wanted = route(depth);
            let key = |p| 4 * lb[p] as i32 + dist(p, target);
            for &p in &frontier[..len] {
                self.each(p, reverse, |q| {
                    if marked[q] != 0 || depth + lb[q] as usize > 10 {
                        return;
                    }
                    marked[q] = 1;
                    let value = if look {
                        let mut best = 100;
                        self.each(q, reverse, |t| {
                            if seen[t] != depth as u8 {
                                best = best.min(key(t));
                            }
                        });
                        best + lb[q] as i32
                    } else {
                        key(q)
                    };
                    let rank = 2 * value + i32::from(q != wanted);
                    if rank >= top[width - 1].0 {
                        return;
                    }
                    let mut j = count.min(width - 1);
                    while j > 0 && top[j - 1].0 > rank {
                        top[j] = top[j - 1];
                        j -= 1;
                    }
                    top[j] = (rank, q);
                    count = (count + 1).min(width);
                });
            }
            len = count;
            for (i, &(_, q)) in top[..len].iter().enumerate() {
                frontier[i] = q;
                seen[q] = depth as u8 + 1;
            }
            if seen[wanted] != depth as u8 + 1 {
                return false;
            }
        }
        true
    }

    #[inline(always)]
    fn each(&self, p: usize, reverse: bool, mut visit: impl FnMut(usize)) {
        if reverse {
            for q in self.prev[p].iter() {
                visit(q);
            }
        } else {
            for q in self.moves(p) {
                if q != p {
                    visit(q);
                }
            }
        }
    }
}
