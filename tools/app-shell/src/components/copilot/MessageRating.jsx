import * as React from 'react';
import { ThumbsDownIcon, ThumbsUpIcon } from '@phosphor-icons/react';
import { Button } from '@/components/ui/button.jsx';
import { cn } from '@/lib/utils';
import { useUI } from '@/i18n';
import { RATING_COMMENT_MAX } from './agentChatApi.js';

/**
 * Thumbs up/down under one stored assistant reply of the agent chat (ETP-6557).
 *
 * A thumb is saved as soon as it is clicked. After a thumbs down an optional comment box opens;
 * sending it saves the thumbs down again with the comment (re-rating replaces the rating). Clicking
 * the selected thumbs down again reopens the box; clicking the selected thumbs up does nothing.
 *
 * Props:
 *   messageId  {string}   the reply's external id
 *   rating     {{value: 'up'|'down', comment: string|null}|null}
 *   onRate     {Function} (messageId, 'up'|'down', comment|null) => Promise; rejects when not saved
 */
export function MessageRating({ messageId, rating, onRate }) {
  const ui = useUI();
  const commentId = React.useId();
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const [commentOpen, setCommentOpen] = React.useState(false);
  const [comment, setComment] = React.useState('');
  const [thanked, setThanked] = React.useState(false);
  const value = rating?.value ?? null;

  const submit = async (next, text = null) => {
    setPending(true);
    setFailed(false);
    try {
      await onRate(messageId, next, text);
      return true;
    } catch {
      setFailed(true);
      return false;
    } finally {
      setPending(false);
    }
  };

  const handleUp = async () => {
    if (value === 'up') return;
    if (await submit('up')) {
      setCommentOpen(false);
      setThanked(true);
    }
  };

  const handleDown = async () => {
    if (value === 'down') {
      setComment(rating?.comment ?? '');
      setCommentOpen(open => !open);
      return;
    }
    if (await submit('down')) {
      setComment('');
      setThanked(false);
      setCommentOpen(true);
    }
  };

  const handleComment = async (event) => {
    event.preventDefault();
    if (!comment.trim()) return;
    if (await submit('down', comment)) {
      setCommentOpen(false);
      setThanked(true);
    }
  };

  return (
    <div className="mt-1 flex flex-col gap-1" data-testid="MessageRating__236b2f">
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('h-6 w-6 text-muted-foreground', value === 'up' && 'text-foreground')}
          aria-label={ui('copilotRateHelpful')}
          aria-pressed={value === 'up'}
          disabled={pending}
          onClick={handleUp}
          data-testid="RateUp__236b2f">
          <ThumbsUpIcon className="h-3.5 w-3.5" weight={value === 'up' ? 'fill' : 'regular'} data-testid="ThumbsUp__236b2f" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn('h-6 w-6 text-muted-foreground', value === 'down' && 'text-foreground')}
          aria-label={ui('copilotRateNotHelpful')}
          aria-pressed={value === 'down'}
          aria-expanded={commentOpen}
          disabled={pending}
          onClick={handleDown}
          data-testid="RateDown__236b2f">
          <ThumbsDownIcon className="h-3.5 w-3.5" weight={value === 'down' ? 'fill' : 'regular'} data-testid="ThumbsDown__236b2f" />
        </Button>
        {failed && (
          <span role="alert" className="text-xs text-destructive">{ui('copilotRatingError')}</span>
        )}
        {!failed && thanked && (
          <span className="text-xs text-muted-foreground">{ui('copilotRatingThanks')}</span>
        )}
      </div>
      {commentOpen && (
        <form onSubmit={handleComment} className="flex flex-col gap-1" data-testid="RatingComment__236b2f">
          <label htmlFor={commentId} className="text-xs text-muted-foreground">
            {ui('copilotRatingCommentLabel')}
          </label>
          <textarea
            id={commentId}
            value={comment}
            onChange={(event) => setComment(event.target.value)}
            maxLength={RATING_COMMENT_MAX}
            rows={2}
            placeholder={ui('copilotRatingCommentPlaceholder')}
            className="w-full resize-none rounded-md border border-border bg-background px-3 py-2 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">{`${comment.length}/${RATING_COMMENT_MAX}`}</span>
            <div className="flex gap-1">
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => setCommentOpen(false)}
                data-testid="RatingCommentSkip__236b2f">
                {ui('copilotRatingCommentSkip')}
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={pending || !comment.trim()}
                data-testid="RatingCommentSend__236b2f">
                {ui('copilotRatingCommentSend')}
              </Button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
