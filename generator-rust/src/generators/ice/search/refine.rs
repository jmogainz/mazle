use super::super::PsychMetrics;
use super::*;
fn profile(g: &Graph, b: &Board) -> [usize; 7] {
    let mut front = [0; 11];
    let mut back = [0; 11];
    let mut one = 0;
    for &k in &g.stops[..g.len] {
        let p = k as usize;
        let f = g.from[p] as usize;
        let r = g.to[p] as usize;
        front[f.min(10)] += 1;
        back[r.min(10)] += 1;
        one += usize::from(f + r == 11);
    }
    let split = (0..=10)
        .map(|i| front[..i].iter().sum::<usize>() + back[..10 - i].iter().sum::<usize>())
        .min()
        .unwrap();
    let mut ends = [false; 4];
    for p in g.prev[b.goal].iter() {
        if g.from[p] <= 10 {
            ends[direction(p, b.goal)] = true;
        }
    }
    [
        g.len,
        front[..5].iter().sum(),
        back[..5].iter().sum(),
        one,
        split,
        g.moves(b.start)
            .iter()
            .filter(|&&p| p != b.start && g.to[p] <= 10)
            .count(),
        ends.iter().filter(|&&e| e).count(),
    ]
}
fn psych(b: &Board) -> PsychMetrics {
    calculate_psychology_score(
        &b.expand(),
        &index_to_pos(b.start, W),
        &index_to_pos(b.goal, W),
        W,
        W,
    )
}
fn rank(g: &Graph, b: &Board) -> i32 {
    let v = g
        .rate(
            b,
            &Route::new(g.path(b)),
            Phase::Test,
            &mut RivalCache::new(),
            i32::MIN,
        )
        .unwrap();
    g.judge(b, v)
}

pub(super) fn valid(g: &Graph, b: &Board) -> bool {
    let m = Rivals::collect(g, b);
    m.total.iter().sum::<i32>() >= 40
        && m.count[2] >= 2
        && Route::new(g.path(b)).cross >= 3
        && profile(g, b)[6] >= 2
}

// Keep the solution and tile inventory fixed. Only polish non-qualifying
// winners, and compare every proposal to the same unmodified finalist.
pub(super) fn polish(
    b: &Board,
    g: &Graph,
    initial: i32,
    valid_winner: bool,
    flag: Option<&AtomicBool>,
) -> Result<Option<Candidate>, ()> {
    let path = g.path(b);
    let m = Rivals::collect(g, b);
    let base = profile(g, b);
    let o = psych(b);
    let cells: Vec<_> = (W..N - W)
        .filter(|&p| p % W > 0 && p % W < W - 1 && p != b.start && p != b.goal)
        .collect();
    let mut best = None;
    let mut best_key = None;
    let eligible = |c: &Board| -> Option<Graph> {
        let h = Graph::build(c)?;
        if h.len < g.len
            || h.path(c) != path
            || profile(&h, c).into_iter().zip(base).any(|(a, b)| a < b)
        {
            return None;
        }
        let r = Rivals::collect(&h, c);
        if r.total.iter().sum::<i32>() < 40 || r.count[2] < m.count[2].max(2) {
            return None;
        }
        // Established rival families must survive ordinary polishing.
        if valid_winner && (r.total != m.total || r.pairs != m.pairs || r.count != m.count) {
            return None;
        }
        if !valid_winner && !valid(&h, c) {
            return None;
        }
        Some(h)
    };
    let mut consider = |c: &Board, h: &Graph| {
        if h.next == g.next {
            return;
        }
        let rating = rank(h, c);
        if rating < initial || rating % QUALIFIED < initial % QUALIFIED {
            return;
        }
        let a = psych(c);
        if a.psychology_score < o.psychology_score
            || a.near_optimal_paths < o.near_optimal_paths
            || a.attractive_decoys < o.attractive_decoys
            || a.commitment_gates < o.commitment_gates
            || a.false_progress_paths < o.false_progress_paths
            || a.decision_ambiguity < o.decision_ambiguity
            || a.path_overlap < o.path_overlap
            || a.early_divergence < o.early_divergence
        {
            return;
        }
        // Require a measurable increase in shared alternatives for an optional
        // swap. Restoring missing independent routes takes precedence in repairs.
        if valid_winner && a.path_overlap_avg < o.path_overlap_avg + 0.001 {
            return;
        }
        let key = (a.attractive_decoys, h.len);
        if best_key.is_none_or(|old| key > old) {
            best_key = Some(key);
            best = Some((c.clone(), rating));
        }
    };
    let mut center = b.clone();
    if !valid_winner {
        // Rotate a wall and two different one-way stops to open a new corridor
        // without changing the counts of any tile, then polish around it.
        'repair: for &i in &cells {
            if cancelled(flag) {
                return Err(());
            }
            if b.tiles[i] != 1 {
                continue;
            }
            for &j in &cells {
                if b.tiles[j] < 5 {
                    continue;
                }
                for &k in &cells {
                    if b.tiles[k] < 5 || b.tiles[k] == b.tiles[j] {
                        continue;
                    }
                    let mut c = b.clone();
                    c.tiles.swap(i, j);
                    c.tiles.swap(i, k);
                    if let Some(h) = eligible(&c) {
                        consider(&c, &h);
                        center = c;
                        break 'repair;
                    }
                }
            }
        }
    }
    for (n, &i) in cells.iter().enumerate() {
        if cancelled(flag) {
            return Err(());
        }
        for &j in &cells[n + 1..] {
            if center.tiles[i] == center.tiles[j] {
                continue;
            }
            let mut c = center.clone();
            c.tiles.swap(i, j);
            if let Some(h) = eligible(&c) {
                consider(&c, &h);
            }
        }
    }
    Ok(best)
}
