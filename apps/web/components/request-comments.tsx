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
	updatedAt: string;
	canEdit?: boolean;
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
						<CommentItem
							key={comment.id}
							comment={comment}
							onSave={async (text) => {
								await api(`${path}/${comment.id}`, {
									method: 'PATCH',
									body: { body: text },
									organizationId,
								});
								await cache.invalidateQueries({ queryKey });
							}}
						/>
					))}
				</ol>
			)}
			<CommentInput
				label='Add a comment'
				placeholder='Add a comment…'
				value={body}
				onChange={setBody}
				unsaved={body.trim() ? 'Send or clear your comment first.' : ''}
				disabled={mutation.isPending}
			/>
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

function CommentItem({
	comment,
	onSave,
}: {
	comment: Comment;
	onSave: (body: string) => Promise<void>;
}) {
	const [draft, setDraft] = useState<string | null>(null);
	const save = useMutation({
		mutationFn: onSave,
		onSuccess: () => setDraft(null),
	});
	const changed = draft !== null && draft.trim() !== comment.body;
	return (
		<li className='comment'>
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
					{comment.updatedAt !== comment.createdAt && (
						<span title={`Edited ${dateTimeLabel(comment.updatedAt)}`}>
							Edited
						</span>
					)}
					{comment.canEdit && draft === null && (
						<button
							type='button'
							className='comment-edit'
							onClick={() => {
								save.reset();
								setDraft(comment.body);
							}}>
							Edit
						</button>
					)}
				</div>
				{draft === null ? (
					<p>{comment.body}</p>
				) : (
					<div className='comment-editor'>
						<CommentInput
							label='Edit comment'
							value={draft}
							onChange={setDraft}
							unsaved={changed ? 'Save or cancel your comment edit first.' : ''}
							disabled={save.isPending}
						/>
						{save.error && <Message error>{save.error.message}</Message>}
						<div className='comment-actions'>
							<button
								type='button'
								className='button'
								disabled={save.isPending}
								onClick={() => setDraft(null)}>
								Cancel
							</button>
							<button
								type='button'
								className='button'
								disabled={!changed || !draft.trim() || save.isPending}
								onClick={() => save.mutate(draft.trim())}>
								{save.isPending ? 'Saving…' : 'Save comment'}
							</button>
						</div>
					</div>
				)}
			</div>
		</li>
	);
}

function CommentInput({
	label,
	placeholder,
	value,
	onChange,
	unsaved,
	disabled,
}: {
	label: string;
	placeholder?: string;
	value: string;
	onChange: (value: string) => void;
	unsaved: string;
	disabled: boolean;
}) {
	return (
		<div className='field'>
			<textarea
				// Saving the surrounding request form must not discard unsaved text.
				ref={(element) => {
					element?.setCustomValidity(unsaved);
				}}
				rows={2}
				maxLength={5000}
				aria-label={label}
				placeholder={placeholder}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				disabled={disabled}
			/>
		</div>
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
