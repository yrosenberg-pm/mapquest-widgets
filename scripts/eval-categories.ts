// Evaluate each Neighborhood Score category query against a real place pool.
// Usage: npx tsx scripts/eval-categories.ts [lat] [lng] (dev server must be running)
import { matchesMqCategoryFromNormalized } from '../lib/mapquestPoiMatch';

const CATEGORIES: Record<string, string> = {
  grocery: 'multi:sic:541105,sic:541101,sic:541103,grocery store,supermarket',
  restaurant: 'q:restaurant',
  coffee: 'multi:sic:581214,sic:581228,q:coffee,q:coffee shop',
  shopping: 'multi:sic:531101,sic:531102,sic:531104,sic:533101,q:shopping mall,q:department store,q:retail',
  pharmacy: 'sic:591205',
  banks: 'multi:sic:602101,q:bank,q:credit union',
  parks: 'multi:sic:799601,sic:799604,sic:799951,sic:799971,q:playground,q:park,q:recreation center',
  fitness: 'sic:799101',
  nightlife: 'multi:sic:581301,q:nightclub,q:theater,q:entertainment venue,q:cocktail bar,q:live music',
  petFriendly: 'multi:sic:074201,sic:074220,q:dog park,q:pet store,q:pet shop,q:veterinary,q:pet supplies,q:animal hospital,q:pet grooming',
  healthcare: 'multi:sic:801101,sic:806201,hospital,urgent care,medical clinic',
  schools: 'multi:sic:821101,sic:821102,sic:821103,sic:821104,sic:822101',
  daycare: 'multi:sic:835101,sic:835071,sic:835999,q:preschool,q:daycare,q:child care,q:nursery school',
  publicTransit: 'multi:sic:411101,sic:411104,sic:411201,sic:401101,sic:413101,sic:448301,metro station,subway station,train station,light rail,trolley,streetcar,ferry terminal,transit center,amtrak,commuter rail',
  evCharging: 'multi:sic:554112,q:ev charging,q:charging station',
};

async function main() {
  const lat = Number(process.argv[2] ?? 34.1592);
  const lng = Number(process.argv[3] ?? -118.5012);
  const url = `http://localhost:3000/api/mapquest?endpoint=search&location=${lat},${lng}&radius=3&pageSize=2500&rawPool=1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`pool fetch failed: ${res.status}`);
  const data = await res.json();
  const pool: Array<{ name: string; sic?: string; sicName?: string; sicNameExt?: string; distance?: number }> =
    (data.results || []).map((r: any) => ({
      name: r.name || r.displayString || '?',
      sic: r.sic, sicName: r.sicName, sicNameExt: r.sicNameExt, distance: r.distance,
    }));
  console.log(`pool size: ${pool.length} @ ${lat},${lng}\n`);
  for (const [cat, mq] of Object.entries(CATEGORIES)) {
    const hits = pool.filter((p) => matchesMqCategoryFromNormalized(p, mq));
    console.log(`=== ${cat} (${hits.length}) ===`);
    for (const h of hits.slice(0, 14)) {
      console.log(`   ${h.name}  [${h.sicName || h.sic || 'no-sic'}]`);
    }
    console.log('');
  }
}
main();
