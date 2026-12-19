import { useEffect, useRef, useState } from 'react';
import type {
  UniversityCbtResult,
  UniversityCbtQuestionsResponse,
  UniversityCbtHistoryResponse,
} from '@scholars/shared';
import {
  ApiError,
  getUniversityCbtHistory,
  getUniversityCbtQuestions,
  submitUniversityCbt,
} from './api';
import { messageForError } from './messages';

type AnswerLabel = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';

export function UniversityCbt({ courseId, onBack }: { courseId: string; onBack: () => void }) {
  const [paper, setPaper] = useState<UniversityCbtQuestionsResponse | null>(null);
  const [result, setResult] = useState<UniversityCbtResult | null>(null);
  const [history, setHistory] = useState<UniversityCbtHistoryResponse['attempts']>([]);
  const [answers, setAnswers] = useState<Record<string, AnswerLabel>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    titleRef.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getUniversityCbtQuestions(courseId, controller.signal)
      .then(setPaper, (err: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            err instanceof ApiError ? messageForError(err.code) : messageForError('network'),
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [courseId]);

  useEffect(() => {
    const controller = new AbortController();
    getUniversityCbtHistory(courseId, controller.signal).then(
      ({ attempts }) => setHistory(attempts),
      () => {
        if (!controller.signal.aborted) setHistory([]);
      },
    );
    return () => controller.abort();
  }, [courseId]);

  async function submit() {
    if (!paper) return;
    setBusy(true);
    setError(null);
    try {
      const scored = await submitUniversityCbt(courseId, {
        submissions: paper.questions.map((question) => ({
          questionId: question.id,
          version: question.version,
          answer: answers[question.id] ?? null,
        })),
      });
      setResult(scored);
      try {
        const { attempts } = await getUniversityCbtHistory(courseId);
        setHistory(attempts);
      } catch {
        // The score is already saved and shown; a history refresh failure must not hide it.
      }
    } catch (err) {
      setError(err instanceof ApiError ? messageForError(err.code) : messageForError('network'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="home university-home" aria-label="Course CBT practice">
      <div className="hero">
        <h1 className="hero-brand">
          <span>Scholars Syndicate</span>
        </h1>
      </div>
      <div className="home-body">
        <section className="card university-cbt" aria-labelledby="university-cbt-title">
          <button className="btn-secondary" type="button" onClick={onBack}>
            Back to courses
          </button>
          <p className="eyebrow">Course CBT</p>
          <h2 id="university-cbt-title" ref={titleRef} tabIndex={-1}>
            {paper ? `${paper.courseCode} · ${paper.courseTitle}` : 'Course practice'}
          </h2>

          {loading && (
            <p className="hint" role="status">
              Loading reviewed questions…
            </p>
          )}
          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          {!loading && !error && paper && !result && paper.questions.length === 0 && (
            <p className="alert-note">
              There are no reviewed, rights-cleared questions for this course yet.
            </p>
          )}

          {history.length > 0 && (
            <section className="cbt-history" aria-labelledby="cbt-history-title">
              <h3 id="cbt-history-title">Recent attempts</h3>
              <ol>
                {history.map((attempt) => (
                  <li key={attempt.id}>
                    <strong>
                      {attempt.score}/{attempt.total} · {attempt.percentage}%
                    </strong>
                    <time dateTime={attempt.attemptedAt}>
                      {new Date(attempt.attemptedAt).toLocaleString()}
                    </time>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {!loading && !error && paper && !result && paper.questions.length > 0 && (
            <>
              <p className="hint">
                {paper.questions.length} questions · Your score and explanations appear after
                submission.
              </p>
              <ol className="university-cbt-list">
                {paper.questions.map((question, index) => (
                  <li className="account-card" key={question.id}>
                    <h3>
                      {index + 1}. {question.stem}
                    </h3>
                    <p className="meta">
                      {question.origin === 'past_question'
                        ? `Past question${question.year ? ` · ${question.year}` : ''}`
                        : 'Practice question'}
                      {' · '}
                      {question.sourceTitle} · page {question.sourcePage}
                    </p>
                    {question.topic && <p className="meta">{question.topic}</p>}
                    <fieldset className="field">
                      <legend className="sr-only">Choose an answer for question {index + 1}</legend>
                      {question.options.map((option) => (
                        <label className="radio-option" key={option.label}>
                          <input
                            type="radio"
                            name={`answer-${question.id}`}
                            value={option.label}
                            checked={answers[question.id] === option.label}
                            onChange={() =>
                              setAnswers((current) => ({
                                ...current,
                                [question.id]: option.label as AnswerLabel,
                              }))
                            }
                          />
                          <span>
                            <strong>{option.label}.</strong> {option.text}
                          </span>
                        </label>
                      ))}
                    </fieldset>
                  </li>
                ))}
              </ol>
              <button type="button" disabled={busy} onClick={submit}>
                {busy ? 'Scoring…' : 'Submit answers'}
              </button>
            </>
          )}

          {result && (
            <section aria-labelledby="cbt-result-title">
              <h3 id="cbt-result-title">
                Your score: {result.score} / {result.total} ({result.percentage}%)
              </h3>
              <ol className="university-cbt-list">
                {result.answers.map((answer, index) => (
                  <li className="account-card" key={answer.questionId}>
                    <h4>
                      {index + 1}. {answer.isCorrect ? 'Correct' : 'Review this answer'}
                    </h4>
                    <p>{answer.stem}</p>
                    <p className="meta">
                      {answer.origin === 'past_question'
                        ? `Past question${answer.year ? ` · ${answer.year}` : ''}`
                        : 'Practice question'}
                      {' · '}
                      {answer.sourceTitle} · page {answer.sourcePage}
                    </p>
                    <p className="meta">
                      Your answer: {answer.selectedAnswer ?? 'Not answered'} · Correct answer:{' '}
                      {answer.correctAnswer}
                    </p>
                    <ul>
                      {answer.options.map((option) => (
                        <li key={option.label}>
                          <strong>{option.label}.</strong> {option.text}
                          {option.label === answer.correctAnswer ? ' · Correct answer' : ''}
                          {option.label === answer.selectedAnswer && !answer.isCorrect
                            ? ' · Your answer'
                            : ''}
                        </li>
                      ))}
                    </ul>
                    <p>{answer.explanation}</p>
                  </li>
                ))}
              </ol>
              <button type="button" className="btn-secondary" onClick={onBack}>
                Return to courses
              </button>
            </section>
          )}
        </section>
      </div>
    </section>
  );
}
