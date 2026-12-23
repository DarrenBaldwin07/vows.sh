'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { api, dateTimeLabel } from '@/lib/api';
import { InitialBadge } from './initial-badge';
import { Message } from './ui';

type Comment = {
	id: string;
	authorName: string;
	source: 'team' | 'customer';
	body: string;
	createdAt: string;
};

export function RequestComments({
	path,
	organizationId,
	userId,
	hint,
}: {
	path: string;
	organizationId?: string | null;
	userId?: string | null;
	hint?: string;
}) {
	const cache = useQueryClient();
	const [body, setBody] = useState('');
	const queryKey = ['request-comments', path, organizationId, userId];
	const query = useQuery({
		queryKey,
		queryFn: ({ signal }) => api<Comment[]>(path, { organizationId, signal }),
		refetchInterval: 15000,
	});
	const mutation = useMutation({
		mutationFn: () =>
			api<Comment>(path, {
				method: 'POST',
				body: { body: body.trim() },
				organizationId,
			}),
		onSuccess: () => {
			setBody('');
			void cache.invalidateQueries({ queryKey });
			// Request lists show comment counts.
			for (const list of ['portal', 'customer', 'customers'])
				void cache.invalidateQueries({ queryKey: [list] });
		},
	});
	return (
		<section className='request-comments' aria-label='Comments'>
			<div className='timeline-heading'>
				<h3>Comments</h3>
				{hint && <span>{hint}</span>}
			</div>
			{query.isPending && (
				<output className='muted small'>Loading comments…</output>
			)}
			{query.error && <Message error>{query.error.message}</Message>}
			{query.data && query.data.length > 0 && (
				<ol className='comment-list'>
					{query.data.map((comment) => (
						<li className='comment' key={comment.id}>
							<InitialBadge id={comment.authorName} name={comment.authorName} />
							<div className='comment-content'>
								<div className='comment-meta'>
									<strong>{comment.authorName}</strong>
									{comment.source === 'team' && (
										<span className='comment-team'>Team</span>
									)}
									<time dateTime={comment.createdAt}>
										{dateTimeLabel(comment.createdAt)}
									</time>
								</div>
								<p>{comment.body}</p>
							</div>
						</li>
					))}
				</ol>
			)}
			<div className='field'>
				<textarea
					// Saving the surrounding request form must not discard an unsent comment.
					ref={(element) => {
						element?.setCustomValidity(
							body.trim() ? 'Send or clear your comment first.' : ''
						);
					}}
					rows={2}
					maxLength={5000}
					aria-label='Add a comment'
					placeholder='Add a comment…'
					value={body}
					onChange={(event) => setBody(event.target.value)}
					disabled={mutation.isPending}
				/>
			</div>
			{mutation.error && <Message error>{mutation.error.message}</Message>}
			<div className='comment-actions'>
				<button
					type='button'
					className='button'
					disabled={!body.trim() || mutation.isPending}
					onClick={() => mutation.mutate()}>
					{mutation.isPending ? 'Sending…' : 'Comment'}
				</button>
			</div>
		</section>
	);
}

export function CommentCount({ count }: { count: number }) {
	if (!count) return null;
	const label = `${count} ${count === 1 ? 'comment' : 'comments'}`;
	return (
		<span className='comment-count' title={label}>
			<MessageSquare size={12} aria-hidden='true' />
			<span aria-hidden='true'>{count}</span>
			<span className='sr-only'>{label}</span>
		</span>
	);
}
