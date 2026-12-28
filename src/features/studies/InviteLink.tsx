import { Navigate, useParams } from 'react-router-dom';
import { PHRASES } from '../../services/login/login';
import { openedInvitation } from '../../services/studies/opened';
import { toast } from '../../ui/Toasts';

// The link in the email. Its secret goes to this tab only, and the address is replaced at once,
// so it stays in no history and no bookmark.
export default function InviteLink() {
  const { id = '', secret = '' } = useParams();
  const before = openedInvitation.read();
  try {
    openedInvitation.write({ id, secret, signed: before?.id === id && before.secret === secret ? before.signed : null });
  } catch {
    toast({ title: PHRASES.noStorage, kind: 'error' });
  }
  return <Navigate replace to="/studies" />;
}
