import { redirect } from 'next/navigation';
import { prozessrolle } from '@/lib/prozess';

export default function RootPage() {
  redirect(prozessrolle() === 'portal' ? '/portal/login' : '/staff/login');
}
