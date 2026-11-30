export const demoApps = {
  finance: {
    clientId: "demo-finance-v1",
    name: "星河财务",
    description: "费用报销、预算与财务报表",
    iconKey: "analytics",
    accent: "from-indigo-600 to-blue-500",
    modules: ["费用报销", "预算管理", "财务报表"],
  },
  projects: {
    clientId: "demo-projects-v1",
    name: "协作项目台",
    description: "项目进度、任务协作与团队空间",
    iconKey: "projects",
    accent: "from-emerald-600 to-teal-500",
    modules: ["我的项目", "团队任务", "里程碑"],
  },
  knowledge: {
    clientId: "demo-knowledge-v1",
    name: "企业知识库",
    description: "制度文档、操作手册与知识检索",
    iconKey: "documents",
    accent: "from-amber-600 to-orange-500",
    modules: ["制度中心", "产品手册", "常见问题"],
  },
} as const;

export type DemoAppSlug = keyof typeof demoApps;

export function isDemoAppSlug(value: string): value is DemoAppSlug {
  return Object.hasOwn(demoApps, value);
}
