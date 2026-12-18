//! Generate a reproducible series, one seed at a time. Timings go to stderr.
use mazle_generator::{generate_ice_puzzle, GenerationConfig};
use std::time::Instant;

fn main() {
    let mut args = std::env::args().skip(1);
    let prefix = args.next().expect("usage: pack PREFIX COUNT [CLOSENESS]");
    let count: usize = args.next().unwrap().parse().unwrap();
    let mut config = GenerationConfig::default();
    if let Some(threshold) = args.next() {
        config.closeness_threshold = threshold.parse().unwrap();
    }
    env_logger::init();
    println!("[");
    for index in 1..=count {
        let seed = format!("{prefix}{index:02}");
        let start = Instant::now();
        let puzzle = generate_ice_puzzle(&seed, &config);
        eprintln!(
            "{} {:.3} ms batch {}",
            seed,
            start.elapsed().as_secs_f64() * 1000.,
            puzzle.selected_batch.unwrap()
        );
        let comma = if index == count { "" } else { "," };
        println!(
            "{}{}",
            serde_json::json!({"seed": seed, "puzzle": puzzle}),
            comma
        );
    }
    println!("]");
}
