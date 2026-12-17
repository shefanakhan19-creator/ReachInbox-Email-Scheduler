import { pool } from '../config/db';
import { reindexAll } from '../services/searchService';

reindexAll()
  .then(async (n) => {
    console.log(`Reindexed ${n} emails into Elasticsearch`);
    await pool.end();
    process.exit(0);
  })
  .catch((err) => {
    console.error('Reindex failed:', err.message);
    process.exit(1);
  });
