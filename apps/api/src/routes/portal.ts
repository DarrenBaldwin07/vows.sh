import { addComment, listComments } from '../services/comments.js';
import { eventHistory } from '../services/event-history.js';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import {
	and,
	eq,
	desc,
	isNull,
	sql,
	customer,
	organization,
	customerAccess,
	customerShareLink,
	portalPath,
	request,
	requestComment,
	requestEvent,
} from '@repo/db';
import { identity, type Env, type ApiContext } from '../context.js';
import { portalRequestInput } from '../validation.js';
import { matchesEmailAccess } from '../services/email-access.js';

export const portalRoutes = new Hono<Env>();
async function authorizePortal(c: ApiContext) {
	const user = identity(c);
	const [link] = c.req.param('workspace')
		? await c
				.get('db')
				.select({ customerId: customerShareLink.customerId })
				.from(portalPath)
				.innerJoin(
					customerShareLink,
					eq(portalPath.shareLinkId, customerShareLink.id)
				)
				.where(
					and(
						eq(
							portalPath.path,
							`/share/${c.req.param('workspace')}/${c.req.param('customer')}`
						),
						isNull(customerShareLink.revokedAt)
					)
				)
		: await c
				.get('db')
				.select({ customerId: customerShareLink.customerId })
				.from(customerShareLink)
				.where(
					and(
						eq(customerShareLink.token, c.req.param('token')!),
						isNull(customerShareLink.revokedAt)
					)
				);
	if (!link)
		throw new HTTPException(404, {
			message: 'This link is unavailable. Ask your contact for a new link.',
		});
	const [owner] = await c
		.get('db')
		.select({
			organizationId: customer.organizationId,
			name: customer.name,
			imageData: customer.imageData,
			archivedAt: customer.archivedAt,
			clerkOrganizationId: organization.clerkOrganizationId,
			internalDomain: organization.internalDomain,
		})
		.from(customer)
		.innerJoin(organization, eq(customer.organizationId, organization.id))
		.where(eq(customer.id, link.customerId));
	if (!owner || owner.archivedAt)
		throw new HTTPException(404, { message: 'This portal is unavailable.' });
	const internalAccess = Boolean(
		owner.internalDomain &&
		matchesEmailAccess(
			{
				kind: 'domain',
				email: owner.internalDomain,
				clerkUserId: null,
			},
			user
		)
	);
	const entries = user.verifiedEmails.length
		? await c
				.get('db')
				.select()
				.from(customerAccess)
				.where(
					and(
						eq(customerAccess.customerId, link.customerId),
						isNull(customerAccess.revokedAt)
					)
				)
		: [];
	const access = entries.find((entry) => matchesEmailAccess(entry, user));
	if (!access && !internalAccess)
		throw new HTTPException(403, {
			message:
				'This account does not have access. Sign in with an allowed, verified email or ask your contact to add you.',
		});
	// Shared rules remain available to every matching verified user.
	if (!internalAccess && access?.kind === 'email') {
		const claimed = await c
			.get('db')
			.update(customerAccess)
			.set({ clerkUserId: user.userId })
			.where(
				and(
					eq(customerAccess.id, access.id),
					isNull(customerAccess.revokedAt),
					sql`(${customerAccess.clerkUserId} is null or ${customerAccess.clerkUserId} = ${user.userId})`
				)
			)
			.returning({ id: customerAccess.id });
		if (!claimed.length)
			throw new HTTPException(403, {
				message: 'This email invitation is no longer available.',
			});
	}
	return {
		customerId: link.customerId,
		owner,
		access,
		// Teammates can open the portal too; their comments must not look like the customer's.
		isTeam: internalAccess || user.organizationId === owner.clerkOrganizationId,
	};
}
async function renderPortal(c: ApiContext) {
	const { customerId, owner } = await authorizePortal(c);
	const rows = await c
		.get('db')
		.select({
			id: request.id,
			title: request.title,
			description: request.description,
			status: request.status,
			updatedAt: request.updatedAt,
			completedAt: request.completedAt,
			completionNote: request.completionNote,
			assigneeId: request.assigneeId,
			commentCount: c
				.get('db')
				.$count(requestComment, eq(requestComment.requestId, request.id)),
		})
		.from(request)
		.where(eq(request.customerId, customerId))
		.orderBy(desc(request.updatedAt));
	const assigneeIds = [
		...new Set(rows.flatMap((row) => (row.assigneeId ? [row.assigneeId] : []))),
	];
	const assignees = assigneeIds.length
		? ((await c.env.portalAssignees?.(
				owner.clerkOrganizationId,
				assigneeIds
			)) ?? [])
		: [];
	const assigneeById = new Map(
		assignees.map(({ id, name, imageUrl }) => [id, { name, imageUrl }])
	);
	const workspace =
		(await c.env
			.workspaceBranding?.(owner.clerkOrganizationId)
			.catch(() => null)) ?? null;
	return c.json({
		customer: { name: owner.name, imageData: owner.imageData },
		workspace,
		requests: rows.map(({ assigneeId, ...row }) => ({
			...row,
			assignee: assigneeId ? (assigneeById.get(assigneeId) ?? null) : null,
		})),
	});
}
async function createPortalRequest(c: ApiContext) {
	const { customerId, owner } = await authorizePortal(c);
	const data = portalRequestInput.parse(await c.req.json());
	const saved = await c.get('db').transaction(async (tx) => {
		const [created] = await tx
			.insert(request)
			.values({
				...data,
				customerId,
				organizationId: owner.organizationId,
				createdBy: identity(c).userId,
				status: 'todo',
			})
			.returning({ id: request.id });
		await tx.insert(requestEvent).values({
			requestId: created!.id,
			actorId: identity(c).userId,
			kind: 'created',
			source: 'customer',
			fromStatus: null,
			toStatus: 'todo',
		});
		await tx
			.update(customer)
			.set({ updatedAt: new Date() })
			.where(eq(customer.id, customerId));
		return created!;
	});
	return c.json(saved, 201);
}
portalRoutes.post('/portal/:workspace/:customer/requests', createPortalRequest);
portalRoutes.post('/portal/:token/requests', createPortalRequest);
portalRoutes.get('/portal/:workspace/:customer', renderPortal);
portalRoutes.get('/portal/:token', renderPortal);

async function findPortalRequest(c: ApiContext, customerId: string) {
	const [row] = await c
		.get('db')
		.select({ id: request.id, customerId: request.customerId })
		.from(request)
		.where(
			and(
				eq(request.id, c.req.param('id')!),
				eq(request.customerId, customerId)
			)
		);
	if (!row) throw new HTTPException(404, { message: 'Request not found.' });
	return row;
}
async function portalEvents(c: ApiContext) {
	const { customerId } = await authorizePortal(c);
	const row = await findPortalRequest(c, customerId);
	return c.json(
		await eventHistory(c.get('db'), row.id, true, c.req.query('cursor'))
	);
}
portalRoutes.get(
	'/portal/:workspace/:customer/requests/:id/events',
	portalEvents
);
portalRoutes.get('/portal/:token/requests/:id/events', portalEvents);

async function portalComments(c: ApiContext) {
	const { customerId } = await authorizePortal(c);
	const row = await findPortalRequest(c, customerId);
	return c.json(await listComments(c.get('db'), row.id));
}
async function createPortalComment(c: ApiContext) {
	const { customerId, access, isTeam } = await authorizePortal(c);
	const row = await findPortalRequest(c, customerId);
	if (isTeam)
		return c.json(await addComment(c, row, 'team', 'Team member'), 201);
	// Without a profile name, use only the address that grants access to this portal.
	const user = identity(c);
	const email = user.verifiedEmails.find((value) =>
		matchesEmailAccess(access!, { ...user, verifiedEmails: [value] })
	);
	return c.json(await addComment(c, row, 'customer', email!), 201);
}
for (const path of [
	'/portal/:workspace/:customer/requests/:id/comments',
	'/portal/:token/requests/:id/comments',
]) {
	portalRoutes.get(path, portalComments);
	portalRoutes.post(path, createPortalComment);
}
