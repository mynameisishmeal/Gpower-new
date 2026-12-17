import { redirect } from 'next/navigation';

// Legacy public signup route disabled; redirect to authenticated user creation page
export default function SignupRedirectPage() {
  redirect('/users/create');
}
