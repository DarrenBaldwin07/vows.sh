import { HTTPException } from 'hono/http-exception';
import {
	and,
	asc,
	eq,
	sql,
	customer,
	requestComment,
	type Database,
	type request,
} from '@repo/db';
import { identity, type ApiContext } from '../context.js';
import { commentInput } from '../validation.js';

// Both the team and customers read this; author IDs stay private.
const publicComment = {
	id: requestComment.id,
	authorName: requestComment.authorName,
	source: requestComment.source,
	body: requestComment.body,
	createdAt: requestComment.createdAt,
	updatedAt: requestComment.updatedAt,
};
// Teammates can change only what they wrote, never a customer's words.
const editableBy = (userId: string) =>
	and(eq(requestComment.source, 'team'), eq(requestComment.authorId, userId))!;

export function listComments(
	db: Database,
	requestId: string,
	teamUserId?: string
) {
	return db
		.select({
			...publicComment,
			...(teamUserId
				? { canEdit: sql<boolean>`${editableBy(teamUserId)}` }
				: {}),
		})
		.from(requestComment)
		.where(eq(requestComment.requestId, requestId))
		.orderBy(asc(requestComment.createdAt), asc(requestComment.id));
}

export async function addComment(
	c: ApiContext,
	row: Pick<typeof request.$inferSelect, 'id' | 'customerId'>,
	source: 'team' | 'customer',
	fallbackName: string
) {
	const { body } = commentInput.parse(await c.req.json());
	const authorName = (await c.env.displayName?.()) || fallbackName;
	return c.get('db').transaction(async (tx) => {
		const [saved] = await tx
			.insert(requestComment)
			.values({
				requestId: row.id,
				authorId: identity(c).userId,
				authorName,
				source,
				body,
			})
			.returning(publicComment);
		await tx
			.update(customer)
			.set({ updatedAt: new Date() })
			.where(eq(customer.id, row.customerId));
		return saved!;
	});
}

export async function editComment(
	c: ApiContext,
	requestId: string,
	commentId: string
) {
	const { body } = commentInput.parse(await c.req.json());
	const [saved] = await c
		.get('db')
		.update(requestComment)
		.set({
			body,
			// Agents compare versions in milliseconds, so every edit must advance by one.
			updatedAt: sql`greatest(now(), ${requestComment.updatedAt} + interval '1 millisecond')`,
		})
		.where(
			and(
				eq(requestComment.id, commentId),
				eq(requestComment.requestId, requestId),
				editableBy(identity(c).userId)
			)
		)
		.returning(publicComment);
	if (!saved)
		throw new HTTPException(403, {
			message: 'You can only edit your own comments.',
		});
	return saved;
}
