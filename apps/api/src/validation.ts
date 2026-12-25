import { z } from 'zod';
import { compileEmailPattern } from './services/email-access.js';

export const statuses = [
	'todo',
	'in_progress',
	'in_review',
	'done',
	'canceled',
] as const;
export const customerImage = z
	.string()
	.max(350000)
	.refine((value) => {
		const match =
			/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
		if (!match) return false;
		const bytes = Buffer.from(match[2]!, 'base64');
		if (bytes.length > 256 * 1024 || bytes.toString('base64') !== match[2])
			return false;
		if (match[1] === 'png')
			return bytes
				.subarray(0, 8)
				.equals(Buffer.from('89504e470d0a1a0a', 'hex'));
		if (match[1] === 'jpeg')
			return bytes.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'));
		return (
			bytes.toString('ascii', 0, 4) === 'RIFF' &&
			bytes.toString('ascii', 8, 12) === 'WEBP'
		);
	}, 'Use a PNG, JPEG, or WebP image under 256 KB.');
export const customerInput = z.object({
	name: z.string().trim().min(1).max(160),
	domain: z.string().trim().max(253).nullable().optional(),
	imageData: customerImage.nullable().optional(),
});
export const requestInput = z.object({
	title: z.string().trim().min(1).max(240),
	description: z.string().max(20000).default(''),
	internalNotes: z.string().max(20000).default(''),
	status: z.enum(statuses).default('todo'),
	assigneeId: z.string().max(200).nullable().default(null),
	completionNote: z.string().max(3000).default(''),
	notifyOnDone: z.boolean().nullable().default(null),
	slackUrl: z.string().max(2000).nullable().default(null),
	linearUrl: z.string().trim().max(2000).nullable().default(null),
});
export const portalRequestInput = requestInput
	.pick({
		title: true,
		description: true,
	})
	.strict();
export const commentInput = z
	.object({ body: z.string().trim().min(1).max(5000) })
	.strict();
export const requestPatchInput = z
	.object({
		title: requestInput.shape.title.optional(),
		description: requestInput.shape.description.removeDefault().optional(),
		internalNotes: requestInput.shape.internalNotes.removeDefault().optional(),
		status: requestInput.shape.status.removeDefault().optional(),
		assigneeId: requestInput.shape.assigneeId.removeDefault().optional(),
		completionNote: requestInput.shape.completionNote
			.removeDefault()
			.optional(),
		notifyOnDone: requestInput.shape.notifyOnDone.removeDefault().optional(),
		slackUrl: requestInput.shape.slackUrl.removeDefault().optional(),
	})
	.strict();
export const accessInput = z.discriminatedUnion('kind', [
	z.object({
		kind: z.literal('email').default('email'),
		email: z.string().trim().toLowerCase().max(320).pipe(z.email()),
	}),
	z.object({
		kind: z.literal('domain'),
		email: z
			.string()
			.trim()
			.toLowerCase()
			.transform((value) => value.replace(/^\*?@/, ''))
			.pipe(
				z
					.string()
					.max(253)
					.regex(
						/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
						'Enter a domain such as tembo.io or @tembo.io.'
					)
			),
	}),
	z.object({
		kind: z.literal('regex'),
		email: z
			.string()
			.trim()
			.min(1)
			.max(500)
			.refine((pattern) => {
				try {
					compileEmailPattern(pattern);
					return true;
				} catch {
					return false;
				}
			}, 'Enter a valid RE2 regex without / delimiters or flags.'),
	}),
]);
export const workspaceSettingsInput = z
	.object({
		internalDomain: accessInput.options[1].shape.email.nullable(),
	})
	.strict();

export const statusInput = z.object({ status: z.enum(statuses) });

// Only Slack message permalinks, never arbitrary URLs or network fetches.
// For replies Slack supplies the root in thread_ts; otherwise ask for a root message link.
export function parseSlackLink(value: string) {
	const url = new URL(value);
	if (
		url.protocol !== 'https:' ||
		!/^[a-z0-9-]+\.slack\.com$/.test(url.hostname) ||
		url.username ||
		url.password ||
		url.port
	)
		throw new Error('Use a Slack message permalink.');
	const match = /^\/archives\/([CG][A-Z0-9]+)\/p(\d{10,})(\d{6})$/.exec(
		url.pathname
	);
	if (!match) throw new Error('Copy the link to the original Slack message.');
	const messageTs = `${match[2]}.${match[3]}`;
	const threadTs = url.searchParams.get('thread_ts') ?? messageTs;
	if (!/^\d{10,}\.\d{6}$/.test(threadTs))
		throw new Error('The Slack thread timestamp is invalid.');
	return {
		channelId: match[1]!,
		messageTs,
		threadTs,
		permalink: url.toString(),
	};
}

export function shouldNotify(input: {
	previousStatus: string;
	status: string;
	enabled: boolean;
	hasThread: boolean;
	previouslyDelivered: boolean;
}) {
	return (
		input.previousStatus !== 'done' &&
		input.status === 'done' &&
		input.enabled &&
		input.hasThread &&
		!input.previouslyDelivered
	);
}
