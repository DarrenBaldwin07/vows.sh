import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { closeDb, eq, getDb, organization } from '@repo/db';
import { createApp } from '../src/app.js';
import type { Identity } from '../src/context.js';

test(
	'customers and the team share one comment thread per authorized request',
	{ skip: !process.env.TEST_DATABASE_URL },
	async () => {
		process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
		const app = createApp();
		const origin = 'http://localhost:3000';
		const key = randomUUID();
		const admin: Identity = {
			userId: `admin-${key}`,
			organizationId: `org-${key}`,
			role: 'org:admin',
			verifiedEmails: [],
		};
		const viewer: Identity = {
			userId: `viewer-${key}`,
			organizationId: null,
			role: null,
			verifiedEmails: ['personal@example.test', 'viewer@acme.test'],
		};
		const outsider: Identity = {
			userId: `outsider-${key}`,
			organizationId: `other-org-${key}`,
			role: 'org:admin',
			verifiedEmails: ['outsider@example.test'],
		};
		async function call(
			path: string,
			method: string,
			body?: unknown,
			who = admin,
			name: string | null = null
		) {
			const response = await app.fetch(
				new Request(`${origin}/api${path}`, {
					method,
					headers: { Origin: origin, 'Content-Type': 'application/json' },
					...(body === undefined ? {} : { body: JSON.stringify(body) }),
				}),
				{ identity: who, displayName: async () => name }
			);
			return { status: response.status, body: await response.json() };
		}
		async function createCustomer(name: string) {
			const customer = (await call('/manage/customers', 'POST', { name })).body;
			const request = (
				await call(`/manage/customers/${customer.id}/requests`, 'POST', {
					title: `${name} request`,
				})
			).body;
			const link = (
				await call(`/manage/customers/${customer.id}/sharing`, 'POST', {})
			).body;
			return {
				id: customer.id as string,
				requestId: request.id as string,
				paths: [link.path, link.legacyPath].map((path: string) =>
					path.replace('/share/', '/portal/')
				),
			};
		}
		try {
			const acme = await createCustomer('Acme');
			const other = await createCustomer('Other');
			const quiet = (
				await call(`/manage/customers/${acme.id}/requests`, 'POST', {
					title: 'No comments here',
				})
			).body;
			const [readable, legacy] = acme.paths.map(
				(path) => `${path}/requests/${acme.requestId}/comments`
			) as [string, string];
			const manage = `/manage/requests/${acme.requestId}/comments`;

			assert.equal(
				(await call(readable, 'POST', { body: 'Hi' }, viewer)).status,
				403
			);
			await call(`/manage/customers/${acme.id}/access`, 'POST', {
				kind: 'domain',
				email: 'acme.test',
			});

			const first = await call(
				readable,
				'POST',
				{ body: ' Any update? ' },
				viewer
			);
			assert.equal(first.status, 201);
			assert.equal(
				(await call(manage, 'POST', { body: 'Shipping Friday.' })).status,
				201
			);
			assert.equal(
				(await call(legacy, 'POST', { body: 'Thanks!' }, viewer, 'Vera Lee'))
					.status,
				201
			);

			const thread = (await call(manage, 'GET')).body;
			assert.deepEqual(
				thread.map((comment: Record<string, string>) => [
					comment.source,
					comment.authorName,
					comment.body,
				]),
				[
					['customer', 'viewer@acme.test', 'Any update?'],
					['team', 'Team member', 'Shipping Friday.'],
					['customer', 'Vera Lee', 'Thanks!'],
				]
			);
			for (const path of [readable, legacy]) {
				const seen = await call(path, 'GET', undefined, viewer);
				assert.deepEqual(seen.body, thread);
				assert.ok(!JSON.stringify(seen.body).includes(key));
			}

			// Counts must belong to each request, not the whole customer.
			for (const requests of [
				(await call(acme.paths[0]!, 'GET', undefined, viewer)).body.requests,
				(await call(`/manage/customers/${acme.id}`, 'GET')).body.requests,
			]) {
				const counts = Object.fromEntries(
					requests.map((row: { id: string; commentCount: number }) => [
						row.id,
						row.commentCount,
					])
				);
				assert.deepEqual(counts, { [acme.requestId]: 3, [quiet.id]: 0 });
			}

			for (const invalid of [
				{ body: '  ' },
				{ body: 'x'.repeat(5001) },
				{ body: 'Hi', source: 'team' },
				{ body: 'Hi', authorName: 'Someone else' },
			])
				assert.equal(
					(await call(readable, 'POST', invalid, viewer)).status,
					400
				);

			// A valid portal must not open another customer's request.
			const crossed = `${acme.paths[0]}/requests/${other.requestId}/comments`;
			for (const method of ['GET', 'POST'])
				for (const [path, who, status] of [
					[crossed, viewer, 404],
					[readable, outsider, 403],
					[manage, outsider, 404],
					[manage, viewer, 403],
				] as const)
					assert.equal(
						(
							await call(
								path,
								method,
								method === 'POST' ? { body: 'Hi' } : undefined,
								who
							)
						).status,
						status,
						`${method} ${path}`
					);

			// Teammates viewing the portal are not labelled as the customer.
			await call('/manage/settings', 'PATCH', {
				internalDomain: 'vendor.test',
			});
			const internal = await call(
				readable,
				'POST',
				{ body: 'From the team' },
				{
					...viewer,
					userId: `internal-${key}`,
					verifiedEmails: ['rep@vendor.test'],
				}
			);
			assert.equal(internal.status, 201);
			assert.equal(internal.body.source, 'team');

			await call(`/manage/customers/${acme.id}`, 'PATCH', { archived: true });
			assert.equal(
				(await call(readable, 'POST', { body: 'Hi' }, viewer)).status,
				404
			);
			assert.equal((await call(manage, 'POST', { body: 'Hi' })).status, 400);
		} finally {
			for (const id of [admin.organizationId!, outsider.organizationId!])
				await getDb()
					.delete(organization)
					.where(eq(organization.clerkOrganizationId, id));
			await closeDb();
		}
	}
);
