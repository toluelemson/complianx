import type { EuAiActQuestion, EuAiActVisibilityCondition, EuAiActQuestionPack, EuAiActStep } from './types';

export function shouldShowQuestion(question: EuAiActQuestion, answers: Record<string, unknown>) {
  if (!question.visibleWhen) return true;
  const matches = (condition: EuAiActVisibilityCondition) =>
    condition.includes !== undefined
      ? Array.isArray(answers[condition.fact]) &&
        (answers[condition.fact] as unknown[]).includes(condition.includes)
      : answers[condition.fact] === condition.equals;
  return (
    (!question.visibleWhen.all?.length ||
      question.visibleWhen.all.every(matches)) &&
    (!question.visibleWhen.any?.length ||
      question.visibleWhen.any.some(matches))
  );
}
export function isQuestionAnswered(question: EuAiActQuestion, value: unknown) {
  if (question.type === 'number') return typeof value === 'number' && Number.isFinite(value);
  if (question.type === 'text') return typeof value === 'string' && value.trim().length > 0;
  return question.type === 'boolean'
    ? typeof value === 'boolean'
    : question.type === 'multi'
      ? Array.isArray(value) && value.length > 0
      : value !== undefined && value !== null && value !== '';
}

export function visibleSteps(steps: EuAiActStep[], answers: Record<string, unknown>, excluded?: Set<string>) {
  return steps
    .map(step => ({
      ...step,
      questions: step.questions.filter(question => !excluded?.has(question.key) && shouldShowQuestion(question, answers)),
    }))
    .filter(step => step.questions.length > 0);
}

export function firstIncompleteStep(steps: EuAiActStep[], answers: Record<string, unknown>) {
  return steps.findIndex(step => step.questions.some(question => question.required && !isQuestionAnswered(question, answers[question.key])));
}


export function pruneHiddenAnswers(pack: EuAiActQuestionPack | null, answers: Record<string, unknown>, keep?: Set<string>) {
  const values = { ...answers };
  for (const step of pack?.steps ?? []) {
    for (const question of step.questions) {
      if (!keep?.has(question.key) && !shouldShowQuestion(question, values)) delete values[question.key];
    }
  }
  return values;
}

export function answerLabel(question: EuAiActQuestion, value: unknown) {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  const values = Array.isArray(value) ? value : [value];
  return values.map(item => question.options?.find(option => option.value === item)?.label ?? String(item)).join(', ');
}
