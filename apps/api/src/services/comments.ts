import {
	asc,
	eq,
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
};

export function listComments(db: Database, requestId: string) {
	return db
		.select(publicComment)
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
