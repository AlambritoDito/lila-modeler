// Writes hotel.lila: the synthetic "Risk Hotel" the web tests use, with one activity left without
// a Responsible so that "fill a gap" has a gap to fill. Run from the repository root:
//   npx tsx docs/design/workspace/tools/fixture.mts <output folder>
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { riskHotelRepository } from '../../../../apps/web/src/RiskHotel.fixture';
import { encodeLila } from '../../../../packages/engine/src/project/lila';
import { processesOf, withProcesses } from '../../../../packages/engine/src/project/index';

const out = process.argv[2]!;
mkdirSync(out, { recursive: true });
const hotel = await riskHotelRepository();
const processes = processesOf(hotel).map((p) => (p.slug !== 'archive' ? p
  : { ...p, model: { ...p.model, xml: p.model.xml.replace(/<lila:responsibility type="R"[^>]*\/>/, '') } }));
writeFileSync(path.join(out, 'hotel.lila'), encodeLila(withProcesses(hotel, processes, { repository: true })));
