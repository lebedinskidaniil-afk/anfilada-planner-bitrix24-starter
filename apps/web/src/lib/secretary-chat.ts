import { revalidatePath } from 'next/cache';
import { prisma } from '@planner/db';

export async function readSecretaryHistory(ownerId: number) {
  const prior = await prisma.secretaryMessage.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' }, take: 30 });
  return prior.reverse().map(({ id, role, content, createdAt }) => ({ id, role, text: content, at: createdAt.toISOString() }));
}

export async function sendSecretaryMessage(ownerId: number, text: string): Promise<string> {
  const prior = await prisma.secretaryMessage.findMany({ where: { ownerId }, orderBy: { createdAt: 'desc' }, take: 10 });
  const history = prior.reverse().map(({ role, content }) => ({ role: role as 'user' | 'assistant', content }));
  await prisma.secretaryMessage.create({ data: { ownerId, role: 'user', content: text } });
  const { askAssistant } = await import('./assistant.js');
  const answer = (await askAssistant(ownerId, text, history)).replace(/\[\/?B\]/g, '').replace(/\[\/?I\]/g, '');
  revalidatePath('/day', 'layout');
  revalidatePath('/week', 'layout');
  revalidatePath('/coordination');
  revalidatePath('/overdue');
  await prisma.secretaryMessage.create({ data: { ownerId, role: 'assistant', content: answer } });
  return answer;
}
