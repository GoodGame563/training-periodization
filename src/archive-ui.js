const exerciseIds = document => new Set(document.cycles.flatMap(cycle => cycle.weeks.flatMap(week => week.sessions.flatMap(session => session.exercises.map(exercise => exercise.id)))));

/** Run inside the existing validated UI commit. Only links removed by this archive edit change. */
export function mutateArchive(document, operation) {
  const before = exerciseIds(document);
  operation(document);
  if (!document.logbook) return;
  const remaining = exerciseIds(document);
  const removed = new Set([...before].filter(id => !remaining.has(id)));
  if (removed.size) document.logbook.links = document.logbook.links.filter(link => !removed.has(link.legacyExerciseId));
}
