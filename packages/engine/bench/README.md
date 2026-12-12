# Benchmark de rendimiento

`npm run bench` ejecuta el benchmark reproducible de LILA-031: un proceso lineal con cinco tareas
constantes y 100 000 casos a través de la API pública `simulate`. Antes de medir hace tres corridas
de 2 000 casos para calentar el JIT; esas corridas quedan fuera del tiempo informado.

El objetivo de aceptación en la máquina de desarrollo de Brito es menos de 1 segundo. La prueba de
regresión usa el mismo runner y un margen deliberadamente holgado de 3 segundos para runners de CI
compartidos. El benchmark verifica los conteos de proceso y de cada tarea para evitar que una
optimización aparente sea en realidad trabajo omitido; comprueba además los seis flujos, los
500 000 completados de tarea, el processing constante y el ciclo exacto de 5 segundos. El comando
sale con código distinto de cero si excede el objetivo local de 1 segundo o si el reloj no es
finito y monótono.

Ejecutar con Node 22 o 24, desde la raíz del repositorio y sin otras cargas intensivas:

```bash
npm run bench
```

El tiempo cubre la simulación y el agregado de métricas. No incluye parseo BPMN, lectura de disco,
arranque de Node/tsx ni el warmup de JIT.

## Synthetic repository and table cell commit (#806, RM-01 § 9)

`npm run synthetic -- --size s|l --seed <n> --out <dir>` writes `synthetic-org-<size>-<seed>.lila`:
the seeded synthetic repository of RM-01 § 9.1 (`packages/engine/test/fixtures/synthetic-org.ts`,
#820), with a diagram for every process (`autoLayout`, then the pool and lanes of `layOutLanes`).
`--size` defaults to `s`, `--seed` to `1` and `--out` to `out/synthetic/` at the repository root.
It prints the archive's sha256 and, for each process of the decoded archive, its flow-node, pool and
lane counts (and how many of each the diagram draws), with the catalog count. The output is never
committed (`.gitignore`); rebuild it from the seed.

The archive is a function of the size, the seed and the engine version (the manifest names it):
the same on every platform, since the ZIP is written by fflate with a fixed timestamp and a fixed
entry order. With engine `2.0.0-alpha.3`:

| Archive | sha256 |
| --- | --- |
| `synthetic-org-s-1.lila` | `dac50364a93b4a92ffea5f04fa8efaec9171ec7f85aabbddf957bcd8c2f3557f` |
| `synthetic-org-l-1.lila` | `38f795ca618f1e1823d577274aada5b30ba70c23f599917aaea52c37de2d4089` |

`packages/engine/test/bench/synthetic-org-lila.test.ts` asserts the `s` one; recompute both on
every engine version bump.

`npm run bench:table` times, on `synthetic-org-l-1.lila` built in memory, the engine half of one
object-table cell commit (RM-01 § 9.3: 100 ms on machine A, 150 ms on machine B for the whole
commit): decoding the archive; a catalog cell commit (one role renamed, then the app's `buildIndex`
over the cached scans); and an element cell commit (one task's reference changed, then the app's
`scanProcesses`, which reads that process again, and `buildIndex`). `buildIndex` and
`scanProcesses` are imported from `apps/web/src/catalogo.ts`. Five runs each after one warm-up,
median and p95, with the machine, OS and Node version. It asserts nothing and exits 0 whatever the
numbers: § 9.3's budgets are measured and recorded, never a CI gate. Until `applyCatalogEdits`
(#805) and `annotateElements` (#804) land, the single edits `updateCatalogObject` and
`annotateElement` stand for them.
