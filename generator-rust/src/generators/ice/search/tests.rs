use super::*;
use crate::generators::ice::{
    compute_prefilter_thresholds, generate_puzzle_with_cancel, get_all_dirs, has_no_stuck_states,
    has_unique_optimal_path, pos_index, simulate_move,
};
use crate::Position;

#[test]
fn compare_with_original_rules() {
    let mut rng = ChaCha8Rng::seed_from_u64(830);
    let mut valid = 0;
    for _ in 0..1200 {
        let b = Board::random(&mut rng);
        let tiles = b.expand();
        for p in 0..N {
            if b.tiles[p] == 1 {
                continue;
            }
            let here = index_to_pos(p, W);
            for (dir, q) in get_all_dirs().into_iter().zip(b.moves(p)) {
                let reference = simulate_move(&tiles, &here, dir, W, W);
                assert_eq!(reference.valid, q != p);
                assert_eq!(pos_index(&reference.pos, W), q);
            }
        }
        let (start, goal) = (index_to_pos(b.start, W), index_to_pos(b.goal, W));
        let path = find_optimal_path(&tiles, &start, &goal, W, W);
        let expected = path.as_ref().is_some_and(|p| p.len() == 11)
            && has_unique_optimal_path(&tiles, &start, &goal, W, W, 10)
            && has_no_stuck_states(&tiles, &start, &goal, W, W);
        let graph = Graph::build(&b);
        assert_eq!(graph.is_some(), expected);
        if let Some(graph) = graph {
            valid += 1;
            assert_eq!(
                graph.path(&b).map(|p| index_to_pos(p, W)).as_slice(),
                path.unwrap()
            );
            let lower_from = b.braking(true);
            let lower_to = b.braking(false);
            for &v in &graph.stops[..graph.len] {
                let p = v as usize;
                assert!(lower_from[p] <= graph.from[p] && lower_to[p] <= graph.to[p]);
            }
        }
    }
    assert!(valid > 0);
}

#[test]
fn daily_is_reproducible_and_cancellable() {
    let mut cfg = GenerationConfig::default();
    let flag = Arc::new(AtomicBool::new(true));
    let seed = "astra-r2-01";
    assert!(generate_puzzle_with_cancel(seed, &cfg, Some(flag)).is_err());
    let p = generate_puzzle_with_cancel(seed, &cfg, None).unwrap();
    cfg.parallel = false;
    cfg.target_moves = Some(10);
    cfg.closeness_threshold = 1.0;
    let again = generate_puzzle_with_cancel(seed, &cfg, None).unwrap();
    assert_eq!(
        serde_json::to_string(&p).unwrap(),
        serde_json::to_string(&again).unwrap()
    );
    assert_eq!((p.width, p.height, p.optimal_moves), (W, W, 10));
    let shift = |p: Position| Position {
        x: p.x - 1,
        y: p.y - 1,
    };
    let inner = p.tiles[1..14]
        .iter()
        .map(|row| row[1..14].to_vec())
        .collect();
    let result = crate::generators::ice::validate_ice_puzzle_interior(
        &inner,
        shift(p.start),
        shift(p.goal),
        Some(10),
    );
    assert!(
        result.valid_tiles && result.unique_optimal && result.meets_target_moves && result.no_stuck
    );
    // Golden counts independently enumerated by tools/rivals.py.
    let board = Board {
        tiles: p.tiles.concat().try_into().unwrap(),
        start: pos_index(&p.start, W),
        goal: pos_index(&p.goal, W),
    };
    let graph = Graph::build(&board).unwrap();
    let route = Route::new(graph.path(&board));
    assert_eq!((route.cross, route.bounce), (3, 1));
    let alternatives = Rivals::collect(&graph, &board);
    assert!(alternatives.diverse());
    assert_eq!(alternatives.total.iter().sum::<i32>(), 62);
    assert_eq!(alternatives.count[2], 11);
    let path = p.solution_path.unwrap();
    assert_eq!(path.len(), 11);
    assert_eq!((path[0], path[10]), (p.start, p.goal));
}

// The archive used a different placement sampler. Recompute the metrics
// on its actual boards, without relying on rounded numbers in old logs.
#[test]
fn controls_clear_the_original_full_filters() {
    #[derive(serde::Deserialize)]
    struct Entry {
        puzzle: PuzzleData,
    }
    let data = include_str!("../../../../tools/full-filter.json");
    let pack: Vec<Entry> = serde_json::from_str(data).unwrap();
    assert_eq!(pack.len(), 61);
    let t = compute_prefilter_thresholds(W, W, 10);
    for Entry { puzzle: p } in pack {
        let tiles = p
            .tiles
            .iter()
            .map(|row| row.iter().map(|&t| TileType::from_u8(t).unwrap()).collect())
            .collect();
        let m = calculate_psychology_score(&tiles, &p.start, &p.goal, W, W);
        assert_eq!(p.difficulty_score, Some(m.psychology_score.round() as i32));
        assert!(
            m.counter_intuitive_moves >= t.min_counter_intuitive
                && (t.min_path_locality..=t.max_path_locality).contains(&m.path_locality)
                && m.direction_changes >= t.min_direction_changes
                && m.decision_ambiguity >= t.min_decision_ambiguity
                && m.near_optimal_paths >= t.min_near_optimal_paths
                && m.path_overlap <= t.max_path_overlap_best
                && m.path_overlap_avg <= t.max_path_overlap_avg
                && m.early_divergence >= t.min_early_divergence
        );
    }
}

#[test]
fn both_families_have_a_working_bootstrap() {
    for foil in [false, true] {
        let (board, _) = (0..16).find_map(|i| restart(i, foil, None)).unwrap();
        let g = Graph::build(&board).unwrap();
        let r = Route::new(g.path(&board));
        assert!(r.matches(foil));
        assert!(g.choices(&r, &board.braking(false)) >= 1);
        for (i, w) in r.dir.windows(2).enumerate() {
            if w[0] == (w[1] ^ 1) {
                let a = r.path[i];
                assert!(board.tiles[a] >= 5);
                assert_eq!(dist(a, r.path[i + 2]), 1);
                assert_eq!(board.tiles[r.path[i + 2]], 4);
            }
        }
    }
}

#[test]
fn crossings_ignore_endpoints_and_duplicate_passes() {
    // Row five runs east and back west through the same column.
    // The vertical slide also meets a horizontal slide at its endpoint.
    let cells = [
        (2, 5),
        (10, 5),
        (3, 5),
        (3, 2),
        (7, 2),
        (7, 9),
        (8, 9),
        (8, 11),
        (11, 11),
        (11, 12),
        (12, 12),
    ];
    let route = Route::new(cells.map(|(x, y)| y * W + x));
    assert_eq!(route.cross, 1);
    assert_eq!(route.bounce, 1);
}

#[test]
fn incremental_graph_and_rival_score_match_recomputation() {
    let mut rng = ChaCha8Rng::seed_from_u64(71);
    let mut cache = RivalCache::new();
    let mut trial = Graph::empty();
    for foil in [false, true] {
        let (mut board, _) = (0..16).find_map(|i| restart(i, foil, None)).unwrap();
        let mut current = Graph::build(&board).unwrap();
        for _ in 0..4000 {
            let mut b = board.clone();
            let edits = b.mutate(&mut rng);
            let changed = trial.update_moves(&current, &b, &edits)
                || board.start != b.start
                || board.goal != b.goal;
            let expected = Graph::build(&b);
            if b.start == board.start
                && b.goal == board.goal
                && trial.shortcut_witness(&current, &Route::new(current.path(&board)))
            {
                assert!(
                    expected.is_none(),
                    "shortcut must also fail a full graph rebuild"
                );
            }
            if changed && trial.rebuild(&b, Some(&current)).is_none() {
                assert!(expected.is_none());
                continue;
            }
            let actual = if changed { &trial } else { &current };
            let full = expected.unwrap();
            assert_eq!(&actual.stops[..actual.len], &full.stops[..full.len]);
            assert_eq!(&actual.backward[..actual.len], &full.backward[..full.len]);
            assert_eq!(actual.from, full.from);
            assert_eq!(actual.to, full.to);
            for &v in &full.stops[..full.len] {
                let p = v as usize;
                assert_eq!(actual.moves(p), full.moves(p));
                assert!(actual.prev[p].iter().eq(full.prev[p].iter()));
            }
            let m = Rivals::collect(&full, &b);
            assert_eq!(
                cache.score(actual, &b),
                m.score() + 1120 * i32::from(m.diverse())
            );
            // Exercise both rollback and continued mutation.
            if roll(&mut rng, 2) == 0 {
                board = b;
                current = full;
            }
        }
    }
}

#[test]
fn score_bounds_preserve_ties_and_only_skip_losing_edits() {
    let mut rng = ChaCha8Rng::seed_from_u64(247);
    let (board, _) = (0..16).find_map(|i| restart(i, false, None)).unwrap();
    let mut cache = RivalCache::new();
    let mut skipped = 0;
    for _ in 0..300 {
        let mut b = board.clone();
        b.mutate(&mut rng);
        let Some(g) = Graph::build(&b) else { continue };
        let route = Route::new(g.path(&b));
        for stage in [Phase::Distract, Phase::Test] {
            let full = g.rate(&b, &route, stage, &mut cache, i32::MIN).unwrap();
            assert_eq!(g.rate(&b, &route, stage, &mut cache, full), Some(full));
            let floor = full + roll(&mut rng, 3000) as i32;
            match g.rate(&b, &route, stage, &mut cache, floor) {
                Some(v) => assert_eq!(v, full),
                None => {
                    assert!(full < floor);
                    skipped += 1;
                }
            }
        }
    }
    assert!(skipped > 0);
}

// Both seeds reached the original three-wave cap. Exercise the same state
// machine as native and pooled WASM and inspect the judge's actual decision.
fn continued_search(seed: &str, min_finishes: usize) {
    let mut search = Search::new(seed, 0);
    let mut jobs = search.restarts();
    loop {
        let pool = jobs
            .into_par_iter()
            .filter_map(|job| job.run(None))
            .collect();
        let Some(next) = search.advance(seed, pool, None).unwrap() else {
            break;
        };
        jobs = next;
    }
    assert!(search.wave > 3);
    let (board, rank) = search.best.unwrap();
    assert!(rank >= QUALIFIED);
    let graph = Graph::build(&board).unwrap();
    assert!(Rivals::collect(&graph, &board).diverse());
    let mut finishes = [false; 4];
    for p in graph.prev[board.goal].iter() {
        if graph.from[p] <= MOVES {
            finishes[direction(p, board.goal)] = true;
        }
    }
    assert!(finishes.into_iter().filter(|v| *v).count() >= min_finishes);
    assert_eq!(finish(board, 0).unwrap().optimal_moves, 10);
}

#[test]
fn pack_fallback_continues_until_qualified() {
    continued_search("astra-r2-10", 3);
}

#[test]
fn deficient_fallback_continues_until_qualified() {
    continued_search("astra-holdout-30", 2);
}

#[test]
fn only_exhaustion_returns_an_unqualified_reserve() {
    // Simulate an unsuccessful final round with a known viable reserve.
    let p = generate_puzzle_with_cancel("astra-r2-01", &GenerationConfig::default(), None).unwrap();
    let board = Board {
        tiles: p.tiles.concat().try_into().unwrap(),
        start: pos_index(&p.start, W),
        goal: pos_index(&p.goal, W),
    };
    let mut search = Search::new("cap", 0);
    search.wave = MAX_WAVES - 1;
    // Offset the score so even a qualifying bonus cannot reach the threshold.
    for wave in [MAX_WAVES - 1, MAX_WAVES] {
        search.round = ROUNDS.len();
        let next = search
            .advance("cap", vec![(board.clone(), -QUALIFIED)], None)
            .unwrap();
        if wave < MAX_WAVES {
            assert_eq!(next.unwrap().len(), RESTARTS);
            assert!(search.best.is_none());
            assert!(search.reserve.is_some());
        } else {
            assert!(next.is_none());
            let (fallback, rank) = search.best.as_ref().unwrap();
            assert!(*rank < QUALIFIED);
            assert_eq!(fallback.tiles, board.tiles);
        }
    }
}
