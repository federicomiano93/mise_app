import { countryOf } from '@mise/shared/market';
import { OWNER_KITCHEN } from '@mise/shared/sections';
import { useSession } from '../session/SessionContext';

// Who is shown the costs register (Spese): whoever runs the place (`canManage`: owner, manager, sales owner) in an ITALIAN venue (it is
// filled from FatturaPA invoices, which only Italy has). ⚠️ NOT the kitchen's owner, who canManage too but whom the rules do not let
// read it (he loads the invoices and does not see the register); an employee never. The rules are the real gate, this is courtesy.
export function useMayOpenExpenses(): boolean {
  const { location, canManage, role } = useSession();
  return canManage && role !== OWNER_KITCHEN && countryOf(location) === 'IT';
}
