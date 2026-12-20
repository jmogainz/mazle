// Read-only audit. Only date keys and aggregate counts are printed.
import pg from 'pg';
import { Redis } from '@upstash/redis';
import { readFileSync } from 'node:fs';
const launch = readFileSync(new URL('../src/game/puzzleGenerator.ts', import.meta.url),'utf8')
  .match(/LAUNCH_DATE_NY = '(\d{4}-\d{2}-\d{2})'/)?.[1];
const today = new Date().toLocaleDateString('en-CA', {timeZone:'America/New_York'});
if (!launch || !process.env.DB_URL) throw Error('Launch date and DB_URL are required');
const db = new pg.Client({connectionString:process.env.DB_URL});
const url = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const token = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
const redis = url && token ? new Redis({url, token}) : null;
try {
  await db.connect();
  const {rows} = await db.query(`
    select to_char(d,'YYYY-MM-DD') as day, p.date is not null as saved
    from generate_series($1::date, $2::date - 1, interval '1 day') d
    left join daily_puzzles p on p.date = d::date order by d`, [launch,today]);
  const missing = rows.filter(r=>!r.saved).map(r=>r.day);
  const gaps = [];
  if (redis) {
    for (let i=0;i<missing.length;i+=50) {
      const dates = missing.slice(i,i+50);
      const batch=redis.pipeline();
      dates.forEach(date=>batch.exists('puzzle:'+date));
      const found=await batch.exec();
      gaps.push(...dates.filter((_,index)=>!found[index]));
    }
  }
  console.log({through:rows.at(-1)?.day,total:rows.length,postgres:rows.length-missing.length,
    redisOnly:redis?missing.length-gaps.length:'unchecked', gaps:redis?gaps:'Redis credentials absent'});
  if (!redis || gaps.length) process.exitCode=2;
} finally { await db.end(); }
