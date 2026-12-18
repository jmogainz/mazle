//! Internal message boundary between independent wasm-bindgen instances.
//! A request is a tag, a little-endian stream and optional parent tiles.
//! Replies are empty for a failed restart, otherwise score and tiles.
use super::*;
use js_sys::{Array, Function, Promise, Uint8Array};
use wasm_bindgen::prelude::*;
use wasm_bindgen_futures::JsFuture;

fn read_board(bytes: &[u8]) -> Result<Board, JsValue> {
    let tiles: [u8; N] = bytes.try_into().map_err(|_| "invalid tile count")?;
    let start = tiles.iter().position(|&v| v == 2).ok_or("missing start")?;
    let goal = tiles.iter().position(|&v| v == 3).ok_or("missing goal")?;
    Ok(Board { tiles, start, goal })
}

fn encode(job: Job) -> Uint8Array {
    let mut data = Vec::with_capacity(9 + N);
    match job {
        Job::Restart(stream, foil) => {
            data.push(foil as u8);
            data.extend(stream.to_le_bytes());
        }
        Job::Polish(stream, round, board) => {
            data.push(2 + round as u8);
            data.extend(stream.to_le_bytes());
            data.extend(board.tiles);
        }
    }
    Uint8Array::from(data.as_slice())
}

#[wasm_bindgen(js_name = runSearchJob, skip_jsdoc)]
pub fn run_search_job(bytes: &[u8]) -> Result<Vec<u8>, JsValue> {
    if bytes.len() < 9 {
        return Err("invalid search job".into());
    }
    let stream = u64::from_le_bytes(bytes[1..9].try_into().unwrap());
    let job = match bytes[0] {
        tag @ 0..=1 => Job::Restart(stream, tag == 1),
        tag if (tag as usize) < 2 + ROUNDS.len() => {
            Job::Polish(stream, tag as usize - 2, read_board(&bytes[9..])?)
        }
        _ => return Err("invalid search round".into()),
    };
    let mut reply = Vec::new();
    if let Some((board, score)) = job.run(None) {
        reply.extend(score.to_le_bytes());
        reply.extend(board.tiles);
    }
    Ok(reply)
}

#[wasm_bindgen(js_name = generateParallel)]
pub async fn generate_parallel(
    seed: String,
    start_batch: usize,
    dispatch: Function,
) -> Result<JsValue, JsValue> {
    let mut search = Search::new(&seed, start_batch);
    let mut jobs = search.restarts();
    loop {
        let requests: Array = jobs.into_iter().map(encode).collect();
        let promise = dispatch
            .call1(&JsValue::UNDEFINED, &requests)?
            .dyn_into::<Promise>()?;
        let results = JsFuture::from(promise).await?.dyn_into::<Array>()?;
        if results.length() != requests.length() {
            return Err("incomplete search batch".into());
        }
        let mut pool = Vec::with_capacity(results.length() as usize);
        for result in results.iter() {
            let bytes = result.dyn_into::<Uint8Array>()?.to_vec();
            if bytes.is_empty() && search.round == 0 {
                continue;
            }
            if bytes.len() != 4 + N {
                return Err("invalid search result".into());
            }
            let score = i32::from_le_bytes(bytes[..4].try_into().unwrap());
            pool.push((read_board(&bytes[4..])?, score));
        }
        let Some(next) = search
            .advance(&seed, pool, None)
            .map_err(|_| "search failed")?
        else {
            break;
        };
        jobs = next;
    }
    let board = search.best.ok_or("no winner")?.0;
    let puzzle = finish(board, start_batch).map_err(|_| "invalid winner")?;
    Ok(serde_wasm_bindgen::to_value(&puzzle)?)
}
