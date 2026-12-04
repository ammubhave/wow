import {and, asc, count, desc, eq, exists, inArray, like, or, type SQL, sql} from "drizzle-orm";
import {z} from "zod";

import {db} from "@/lib/db";
import * as schema from "@/lib/db/schema";
import {adminOnly} from "@/server/admin-access";

import {procedure} from "./base";

const adminProcedure = procedure.use(adminOnly);

const SORTS = ["name", "email", "createdAt", "lastActiveAt", "workspaceCount"] as const;

/** The ADMIN_USER_IDS secret, read the way admin() in auth.ts reads it. */
const envAdminIds = () =>
  new Set(
    (process.env.ADMIN_USER_IDS ?? "")
      .split(",")
      .map(id => id.trim())
      .filter(Boolean)
  );

/** What whoever runs WOW sees on /admin: everyone's accounts, and every workspace to filter by. */
export const adminRouter = {
  workspaces: adminProcedure.handler(async () => {
    const rows = await db
      .select({
        id: schema.organization.id,
        slug: schema.organization.slug,
        name: schema.organization.name,
        teamName: schema.organization.teamName,
        archived: sql<number>`${schema.organization.archivedAt} is not null`,
        members: count(schema.member.id),
      })
      .from(schema.organization)
      .leftJoin(schema.member, eq(schema.member.organizationId, schema.organization.id))
      .groupBy(schema.organization.id)
      // Live workspaces first, newest first; archived ones after.
      .orderBy(
        asc(sql`${schema.organization.archivedAt} is not null`),
        desc(schema.organization.createdAt)
      );
    return rows.map(row => ({...row, archived: row.archived === 1}));
  }),

  users: adminProcedure
    .input(
      z.object({
        search: z.string().max(200).default(""),
        workspaceId: z.string().max(200).nullish(),
        page: z.number().int().min(0).default(0),
        pageSize: z.number().int().min(5).max(100).default(25),
        sortBy: z.enum(SORTS).default("lastActiveAt"),
        sortDirection: z.enum(["ascending", "descending"]).default("descending"),
      })
    )
    .handler(async ({input}) => {
      // Spelled out with table names: Drizzle leaves them off a column of the outer query, and in
      // the subquery a bare "id" would be the session's or membership's own.
      const lastActiveAt = sql<
        number | null
      >`(select max(s."updated_at") from "session" s where s."user_id" = "user"."id" and s."impersonated_by" is null)`;
      const workspaceCount = sql<number>`(select count(*) from "member" mb where mb."user_id" = "user"."id")`;
      const filters: SQL[] = [];
      const search = input.search.trim().toLowerCase();
      if (search) {
        const pattern = `%${search.replace(/[\\%_]/g, c => `\\${c}`)}%`;
        const match = or(
          like(sql`lower(${schema.user.name})`, sql`${pattern} escape '\\'`),
          like(sql`lower(${schema.user.email})`, sql`${pattern} escape '\\'`)
        );
        if (match) filters.push(match);
      }
      if (input.workspaceId) {
        filters.push(
          exists(
            db
              .select({one: sql`1`})
              .from(schema.member)
              .where(
                and(
                  eq(schema.member.userId, schema.user.id),
                  eq(schema.member.organizationId, input.workspaceId)
                )
              )
          )
        );
      }
      const where = filters.length > 0 ? and(...filters) : undefined;
      const sortColumn = {
        name: sql`lower(${schema.user.name})`,
        email: sql`lower(${schema.user.email})`,
        createdAt: schema.user.createdAt,
        lastActiveAt,
        workspaceCount,
      }[input.sortBy];
      const direction = input.sortDirection === "ascending" ? asc : desc;

      const [totalRow] = await db.select({total: count()}).from(schema.user).where(where);
      const users = await db
        .select({
          id: schema.user.id,
          name: schema.user.name,
          email: schema.user.email,
          image: schema.user.image,
          role: schema.user.role,
          banned: schema.user.banned,
          createdAt: schema.user.createdAt,
          lastActiveAt,
          workspaceCount,
        })
        .from(schema.user)
        .where(where)
        .orderBy(direction(sortColumn), asc(schema.user.id))
        .limit(input.pageSize)
        .offset(input.page * input.pageSize);

      const memberships =
        users.length === 0
          ? []
          : await db
              .select({
                userId: schema.member.userId,
                id: schema.organization.id,
                slug: schema.organization.slug,
                name: schema.organization.name,
                teamName: schema.organization.teamName,
                role: schema.member.role,
              })
              .from(schema.member)
              .innerJoin(
                schema.organization,
                eq(schema.organization.id, schema.member.organizationId)
              )
              .where(
                inArray(
                  schema.member.userId,
                  users.map(user => user.id)
                )
              )
              .orderBy(desc(schema.member.createdAt));
      const admins = envAdminIds();
      return {
        total: totalRow?.total ?? 0,
        users: users.map(user => ({
          ...user,
          lastActiveAt: user.lastActiveAt === null ? null : new Date(user.lastActiveAt),
          isAdmin: admins.has(user.id) || user.role === "admin",
          workspaces: memberships
            .filter(membership => membership.userId === user.id)
            .map(({id, slug, name, teamName, role}) => ({id, slug, name, teamName, role})),
        })),
      };
    }),
};
