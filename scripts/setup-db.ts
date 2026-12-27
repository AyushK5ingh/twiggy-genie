import { db } from '../lib/db';

const sql = await db();
const [n] = await sql`select (select count(*)::int from restaurants) as restaurants, (select count(*)::int from dishes) as dishes`;
console.log(`Database ready: ${n.restaurants} restaurants, ${n.dishes} dishes.`);
await sql.end();
