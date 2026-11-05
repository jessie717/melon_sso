export const clientIcons = [
  { key: "analytics", label: "数据分析", staticPath: "/app-icons/analytics.svg" },
  { key: "dashboard", label: "工作台", staticPath: "/app-icons/dashboard.svg" },
  { key: "documents", label: "文档", staticPath: "/app-icons/documents.svg" },
  { key: "people", label: "人员", staticPath: "/app-icons/people.svg" },
  { key: "projects", label: "项目", staticPath: "/app-icons/projects.svg" },
] as const;

export type ClientIconKey = (typeof clientIcons)[number]["key"];

export function isClientIconKey(value: unknown): value is ClientIconKey {
  return (
    typeof value === "string" &&
    clientIcons.some((icon) => icon.key === value)
  );
}
