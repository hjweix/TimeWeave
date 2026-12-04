export const TASK_QUADRANTS = [
  {
    priority: 3,
    title: "重要且紧急",
    color: "text-danger",
    marker: "border-danger",
  },
  {
    priority: 2,
    title: "重要但不紧急",
    color: "text-warning",
    marker: "border-warning",
  },
  {
    priority: 1,
    title: "紧急但不重要",
    color: "text-accent",
    marker: "border-accent",
  },
  {
    priority: 0,
    title: "不重要不紧急",
    color: "text-success",
    marker: "border-success",
  },
] as const;

export function quadrantForPriority(priority: number) {
  return TASK_QUADRANTS.find((quadrant) => quadrant.priority === priority)
    ?? TASK_QUADRANTS[TASK_QUADRANTS.length - 1];
}
