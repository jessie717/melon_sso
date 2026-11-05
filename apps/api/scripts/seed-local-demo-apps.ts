import { createDatabase, schema } from "@melon-sso/database";

if (process.env.APP_ENV !== "local" || !process.env.DATABASE_URL) {
  throw new Error("Demo applications can only be seeded with local configuration.");
}

const applications = [
  {
    clientId: "demo-finance-v1",
    clientType: "public",
    name: "星河财务",
    description: "费用报销、预算与财务报表",
    iconKey: "analytics",
    slug: "finance",
  },
  {
    clientId: "demo-projects-v1",
    clientType: "public",
    name: "协作项目台",
    description: "项目进度、任务协作与团队空间",
    iconKey: "projects",
    slug: "projects",
  },
  {
    clientId: "demo-knowledge-v1",
    clientType: "public",
    name: "企业知识库",
    description: "制度文档、操作手册与知识检索",
    iconKey: "documents",
    slug: "knowledge",
  },
] as const;

const database = createDatabase(process.env.DATABASE_URL);

try {
  for (const application of applications) {
    const url = `http://localhost:3000/demo-apps/${application.slug}`;
    await database.db
      .insert(schema.oidcClients)
      .values({
        clientId: application.clientId,
        clientSecretHash: null,
        clientType: application.clientType,
        name: application.name,
        description: application.description,
        iconKey: application.iconKey,
        launchUrl: url,
        redirectUris: [url],
        postLogoutRedirectUris: [`${url}?logged_out=1`],
        allowedScopes: ["openid", "profile", "email"],
        status: "enabled",
      })
      .onConflictDoUpdate({
        target: schema.oidcClients.clientId,
        set: {
          clientSecretHash: null,
          clientType: application.clientType,
          name: application.name,
          description: application.description,
          iconKey: application.iconKey,
          launchUrl: url,
          redirectUris: [url],
          postLogoutRedirectUris: [`${url}?logged_out=1`],
          allowedScopes: ["openid", "profile", "email"],
          status: "enabled",
          updatedAt: new Date(),
        },
      });
  }
  console.log(`Seeded ${applications.length} local OIDC demo applications.`);
} finally {
  await database.close();
}
