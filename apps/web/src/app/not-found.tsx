import { NotFoundState } from '@/components/not-found-state';
import { bedient } from '@/lib/prozess';

// notFound() außerhalb von Staff-/Portal-Bereich (z. B. abgeschaltete Module im
// Staff-Layout, öffentliche Signaturseiten). Ohne diese Datei erschiene Nexts
// englische Standardseite. Unbekannte Adressen beantwortet schon der Proxy.
export default function RootNotFound() {
  return (
    <NotFoundState
      layout="page"
      links={[
        ...(bedient('kanzlei') ? [{ href: '/staff/dashboard', label: 'Zum Kanzlei-Bereich' }] : []),
        ...(bedient('portal') ? [{ href: '/portal/dashboard', label: 'Zum Mandantenportal' }] : []),
      ]}
    />
  );
}
