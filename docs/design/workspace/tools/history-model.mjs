// The model of the history of 4.8 (part 4) was the seed of the module, and is now the module:
//   apps/web/src/studio/historia/          the rules, without React or bpmn-js (#1086)
//   …/historia/world.testkit.ts            the random world and its oracle, from this model
//   npx vitest run apps/web/src/studio/historia                                       2,000 sequences
//   HISTORY_SEQUENCES=20000 npx vitest run apps/web/src/studio/historia/sequences     the long run
//   node tools/history-bench.mjs           over two real bpmn-js modelers
// The model as it was: `git log --follow` of this file.
console.log('The history is apps/web/src/studio/historia/: npx vitest run apps/web/src/studio/historia');
