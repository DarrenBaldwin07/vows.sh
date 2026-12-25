'use client';
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from '@repo/ui/components/select';

import { LinearIssueLink } from './linear-issue-link';
import { RequestComments } from './request-comments';
import { RequestTimeline } from './request-timeline';
import { useState, type FormEvent } from 'react';
import { useAuth } from '@clerk/nextjs';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
	api,
	dateLabel,
	statuses,
	statusLabels,
	type RequestDetail,
} from '@/lib/api';
import { Field, Loading, Message, Modal } from './ui';

export function RequestEditor({
	customerId,
	requestId,
	onClose,
}: {
	customerId: string;
	requestId: string | null;
	onClose: () => void;
}) {
	const { orgId } = useAuth();
	const cache = useQueryClient();
	const [confirmSend, setConfirmSend] = useState(false);
	const query = useQuery({
		queryKey: ['request', orgId, requestId],
		queryFn: () =>
			api<RequestDetail>(`/manage/requests/${requestId}`, {
				organizationId: orgId,
			}),
		enabled: Boolean(requestId),
		refetchInterval: 15000,
	});
	const members = useQuery({
		queryKey: ['members', orgId],
		queryFn: () =>
			api<{ id: string; name: string }[]>('/manage/members', {
				organizationId: orgId,
			}),
	});
	const save = useMutation({
		mutationFn: (body: unknown) =>
			api(
				requestId
					? `/manage/requests/${requestId}`
					: `/manage/customers/${customerId}/requests`,
				{ method: requestId ? 'PUT' : 'POST', body, organizationId: orgId }
			),
		onSuccess: () => {
			void cache.invalidateQueries({
				queryKey: ['customer', orgId, customerId],
			});
			void cache.invalidateQueries({ queryKey: ['customers', orgId] });
			onClose();
		},
	});
	const notify = useMutation({
		mutationFn: () =>
			api(`/manage/requests/${requestId}/notify`, {
				method: 'POST',
				body: {},
				organizationId: orgId,
			}),
		onSuccess: () => {
			setConfirmSend(false);
			void cache.invalidateQueries({ queryKey: ['request', orgId, requestId] });
		},
	});
	function submit(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		const data = new FormData(event.currentTarget);
		save.mutate({
			title: data.get('title'),
			description: data.get('description'),
			internalNotes: data.get('internalNotes'),
			status: data.get('status'),
			assigneeId:
				data.get('assigneeId') === 'unassigned'
					? null
					: data.get('assigneeId') || null,
			completionNote: data.get('completionNote'),
			slackUrl: data.get('slackUrl') || null,
			...(!requestId ? { linearUrl: data.get('linearUrl') || null } : {}),
			notifyOnDone:
				data.get('notifyOnDone') === 'inherit'
					? null
					: data.get('notifyOnDone') === 'on',
		});
	}
	const row = query.data;
	return (
		<Modal
			title={requestId ? 'Request details' : 'New request'}
			onClose={onClose}
			wide>
			{(requestId && query.isPending) || members.isPending ? (
				<Loading variant='form' />
			) : query.error || members.error ? (
				<Message error>
					{query.error?.message ?? members.error?.message}
				</Message>
			) : (
				<form className='form-stack' onSubmit={submit}>
					<Field label='Title'>
						<input
							name='title'
							defaultValue={row?.title}
							placeholder='Request title'
							required
							maxLength={240}
						/>
					</Field>
					<div className='form-grid'>
						<Field label='Status'>
							<Select
								key={row?.status ?? 'todo'}
								name='status'
								defaultValue={row?.status ?? 'todo'}>
								<SelectTrigger aria-label='Status'>
									<SelectValue />
								</SelectTrigger>
								<SelectContent position='popper'>
									<SelectGroup>
										{statuses.map((s) => (
											<SelectItem value={s} key={s}>
												{statusLabels[s]}
											</SelectItem>
										))}
									</SelectGroup>
								</SelectContent>
							</Select>
						</Field>
						<Field label='Assigned to'>
							<Select
								name='assigneeId'
								defaultValue={row?.assigneeId ?? 'unassigned'}>
								<SelectTrigger aria-label='Assigned to'>
									<SelectValue />
								</SelectTrigger>
								<SelectContent position='popper'>
									<SelectGroup>
										<SelectItem value='unassigned'>Unassigned</SelectItem>
										{row?.assigneeId &&
											!members.data?.some((m) => m.id === row.assigneeId) && (
												<SelectItem value={row.assigneeId} disabled>
													Former teammate — choose a new assignee
												</SelectItem>
											)}
										{members.data?.map((m) => (
											<SelectItem key={m.id} value={m.id}>
												{m.name}
											</SelectItem>
										))}
									</SelectGroup>
								</SelectContent>
							</Select>
						</Field>
					</div>
					<Field label='Description' hint='Visible to the customer.'>
						<textarea
							name='description'
							rows={4}
							defaultValue={row?.description}
							placeholder='Describe the request…'
							maxLength={20000}
						/>
					</Field>
					<Field label='Internal notes' hint='Only your team can see this.'>
						<textarea
							name='internalNotes'
							rows={3}
							defaultValue={row?.internalNotes}
							placeholder='Notes for your team…'
							maxLength={20000}
						/>
					</Field>
					{requestId && (
						<RequestComments
							path={`/manage/requests/${requestId}/comments`}
							organizationId={orgId}
							hint='Visible to the customer'
						/>
					)}
					<div className='form-section'>
						<h3>Slack notification</h3>
						<Field
							label='Original Slack thread'
							hint='Copy the link to the original message at the top of the thread. Add the Vows bot to the channel first.'>
							<input
								name='slackUrl'
								type='url'
								defaultValue={row?.slackUrl ?? ''}
								placeholder='https://your-team.slack.com/archives/…'
							/>
						</Field>
						<Field label='Notify customer when done'>
							<Select
								name='notifyOnDone'
								defaultValue={
									row?.notifyOnDone == null
										? 'inherit'
										: row.notifyOnDone
											? 'on'
											: 'off'
								}>
								<SelectTrigger aria-label='Notify customer when done'>
									<SelectValue />
								</SelectTrigger>
								<SelectContent position='popper'>
									<SelectGroup>
										<SelectItem value='inherit'>
											Use workspace setting
										</SelectItem>
										<SelectItem value='on'>
											Notify in original thread
										</SelectItem>
										<SelectItem value='off'>Don’t notify</SelectItem>
									</SelectGroup>
								</SelectContent>
							</Select>
						</Field>
						<Field
							label='Completion note'
							hint='Visible to the customer and included in the Slack notification.'>
							<textarea
								name='completionNote'
								rows={2}
								defaultValue={row?.completionNote}
								placeholder='Tell the customer what’s ready…'
								maxLength={3000}
							/>
						</Field>
						{row?.deliveries.map((d) => (
							<div className='delivery-row' key={d.id}>
								<span className={`delivery-state delivery-${d.status}`}>
									{d.status}
								</span>
								<span>
									{d.lastError ||
										(d.sentAt
											? `Sent ${dateLabel(d.sentAt)}`
											: 'Completion update')}
								</span>
							</div>
						))}
						{row?.status === 'done' && row.slackUrl && (
							<div className='resend-box'>
								{confirmSend ? (
									<>
										<p className='small muted'>
											This sends another update using the saved request. Check
											the Slack thread first if a previous delivery is
											uncertain.
										</p>
										<button
											type='button'
											className='button'
											disabled={notify.isPending}
											onClick={() => notify.mutate()}>
											Confirm send
										</button>
										<button
											type='button'
											className='text-button'
											onClick={() => setConfirmSend(false)}>
											Cancel
										</button>
									</>
								) : (
									<button
										type='button'
										className='button'
										onClick={() => setConfirmSend(true)}>
										Send update to thread
									</button>
								)}
							</div>
						)}
						{notify.error && <Message error>{notify.error.message}</Message>}
						{notify.isSuccess && <Message>Update queued.</Message>}
					</div>
					{!requestId && (
						<div className='form-section'>
							<h3>Linear issue</h3>
							<Field
								label='Linear issue URL'
								hint='Optional. Connect Linear in Integrations first. The issue’s status will apply when you create this request.'>
								<input
									name='linearUrl'
									type='url'
									maxLength={2000}
									placeholder='https://linear.app/team/issue/ENG-123/title'
								/>
							</Field>
						</div>
					)}
					{requestId && (
						<>
							<LinearIssueLink
								key={`${requestId}:${row?.linear?.url ?? ''}`}
								requestId={requestId}
								customerId={customerId}
								organizationId={orgId}
								link={row?.linear ?? null}
							/>
							<RequestTimeline
								path={`/manage/requests/${requestId}/events`}
								organizationId={orgId}
							/>
						</>
					)}
					{save.error && <Message error>{save.error.message}</Message>}
					<div className='form-actions'>
						<button type='button' className='button' onClick={onClose}>
							Cancel
						</button>
						<button className='button primary' disabled={save.isPending}>
							{save.isPending
								? 'Saving…'
								: requestId
									? 'Save changes'
									: 'Create request'}
						</button>
					</div>
				</form>
			)}
		</Modal>
	);
}
