import type { Metadata } from 'next';
import { GroupPage } from '@/components/GroupPage';

export const metadata: Metadata = { title: 'Join a group order on Twiggy Genie', description: 'Say what you can’t eat, then add your dishes.', robots: { index: false } };
export default async function Page({ params }: { params: Promise<{ code: string }> }) {
  return <GroupPage code={(await params).code} />;
}
