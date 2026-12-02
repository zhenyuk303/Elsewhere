import { useId, useRef, useState, type FormEvent } from 'react'
import type { CommunityComment } from './communitySocial'

const commentDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' })

function CommentCopy({ comment, authorId }: { comment: CommunityComment; authorId: number | null }) {
  return <>
    <div className="community-comment-byline">
      <strong>{comment.author}</strong>
      {comment.ownerId === authorId && <span>Author</span>}
      {comment.privateLegacy && <span>Only you</span>}
      <time dateTime={comment.createdAt}>{commentDate.format(new Date(comment.createdAt))}</time>
    </div>
    <p>{comment.body}</p>
  </>
}

export function CommunityPostComments({ comments, authorId, canReply, loading, error, onComment }: {
  comments: CommunityComment[]
  authorId: number | null
  canReply: boolean
  loading: boolean
  error: string
  onComment: (body: string, replyTo?: string) => void | Promise<void>
}) {
  const heading = useId()
  const inputId = useId()
  const input = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState('')
  const [saving, setSaving] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const inFlight = useRef(false)
  const [selectedComment, setSelectedComment] = useState<CommunityComment>()
  const parentComments = comments.filter(comment => !comment.replyTo)

  async function postComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const body = text.trim()
    if (loading || inFlight.current || !body) return
    inFlight.current = true
    setSaving(true)
    setSubmitError('')
    try {
      await onComment(body, selectedComment?.id)
      setText('')
      setSelectedComment(undefined)
      input.current?.focus({ preventScroll: true })
    } catch (failure) {
      setSubmitError(failure instanceof Error ? failure.message : 'Could not post this comment.')
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return <section className="community-comments" aria-labelledby={heading}>
    <h3 id={heading}>Comments <span>{comments.length}</span></h3>
    {parentComments.length === 0 && <p className="community-comment-empty">No comments yet.</p>}
    {parentComments.length > 0 && (
      <ol className="community-comment-list" aria-label="Post comments">
        {parentComments.map(comment => {
          const replies = comments.filter(reply => reply.replyTo === comment.id)
          return <li key={comment.id}>
            <CommentCopy comment={comment} authorId={authorId} />
            {canReply && <button className="community-comment-reply" type="button" onClick={() => {
              setSelectedComment(comment)
              input.current?.focus()
            }}>Reply <span className="community-sr-only">to {comment.author}</span></button>}
            {replies.length > 0 && <ol className="community-comment-replies" aria-label={`Replies to ${comment.author}`}>
              {replies.map(reply => <li key={reply.id}><CommentCopy comment={reply} authorId={authorId} /></li>)}
            </ol>}
          </li>
        })}
      </ol>
    )}
    <form className="community-comment-form" onSubmit={postComment}>
      <label htmlFor={inputId}>{selectedComment ? `Reply to ${selectedComment.author}` : 'Write a comment'}</label>
      <textarea id={inputId} ref={input} rows={3} maxLength={2000} value={text} readOnly={saving}
        onChange={event => setText(event.currentTarget.value)} />
      <div className="community-comment-actions">
        {selectedComment && <button type="button" onClick={() => {
          setSelectedComment(undefined)
          input.current?.focus({ preventScroll: true })
        }}>Cancel reply</button>}
        <button type="submit" disabled={loading || saving || !text.trim()}>{selectedComment ? 'Post reply' : 'Post comment'}</button>
      </div>
    </form>
    {(submitError || error) && <p className="community-social-error" role="status">{submitError || error}</p>}
  </section>
}
