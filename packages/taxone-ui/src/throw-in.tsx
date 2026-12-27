'use client';

import { ArrowRight, Camera, CheckCircle2, FolderOpen, PackageOpen } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { inboundSkippedText } from '@taxone/core/client';
import { refreshAfterAnswer } from './action-call';
import { ErrorNote } from './bits';
import { useTaxone } from './config';
import { bankSummary, plainDuplicates, type UploadResult } from './inbound-upload';
import { useFileDrop, useInboundUploads } from './use-file-drop';

/** Was nach dem Hineinwerfen zu sagen ist: zuerst das Gute, dann die Ausnahmen. */
function arrivedText(result: UploadResult, product: string): string {
  const parts: string[] = [];
  if (result.bank) parts.push(bankSummary(result.bank, product));
  const count = result.created.length;
  if (count > 0) {
    parts.push(count === 1 ? 'Der Beleg ist angekommen.' : `${count} Belege sind angekommen.`);
    parts.push(
      result.created.some((entry) => entry.reading)
        ? `${product} liest ${count === 1 ? 'ihn' : 'sie'} jetzt. Was dann noch fehlt, fragt es nach. Das geht auch später.`
        : `Was noch fehlt, fragt ${product} nach. Das geht auch später.`,
    );
  }
  // Kam nur eine Datei, und die war doppelt, genügt „Den …".
  const alone =
    result.duplicates.length === 1 && count === 0 && result.skipped.length === 0 && !result.bank;
  const plain = plainDuplicates(result).count;
  if (plain > 0) {
    parts.push(
      plain === 1 && alone
        ? `Den hatten Sie schon hineingeworfen. Doppelt legt ${product} nichts ab.`
        : `${plain === 1 ? 'Eine Datei' : `${plain} davon`} hatten Sie schon hineingeworfen.`,
    );
  }
  // Doppelte, deren Beleg aussortiert ist: wohl versehentlich. Zum Zurückholen steht ein Link darunter.
  const setAside = result.setAside?.length ?? 0;
  if (setAside > 0) {
    parts.push(
      setAside === 1
        ? `${alone ? 'Den' : 'Eine Datei'} hatten Sie aussortiert.`
        : `${setAside} davon hatten Sie aussortiert. Unter „Aussortiertes ansehen" lassen sie sich zurückholen.`,
    );
  }
  const missed = inboundSkippedText(result.skipped, 2);
  if (missed) parts.push(missed);
  return parts.join(' ') || 'Es ist nichts angekommen.';
}

/**
 * „Beleg reinwerfen": fotografieren, Datei wählen oder hineinziehen. Mehr muss
 * die Nutzerin nicht tun. Es folgt kein Formular; was fehlt, fragt taxone in
 * der Zuordnung nach.
 */
export function ThrowIn({ className = '' }: { className?: string }) {
  const router = useRouter();
  const { paths, product } = useTaxone();
  const [result, setResult] = useState<UploadResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  // Was während des Hochladens dazukommt, wartet und geht danach mit; die Meldung kommt am Ende.
  const uploads = useInboundUploads(paths.inboundUpload, (outcome) => {
    if (!outcome.ok) return setError(outcome.error);
    setResult(outcome.data);
    // Riss die Verbindung bei den letzten Dateien ab, bleibt die Meldung dazu stehen.
    refreshAfterAnswer(router, outcome);
  });
  const { uploading, waiting } = uploads;

  function upload(files: File[]) {
    if (files.length === 0) return;
    if (!uploading) {
      setError(null);
      setResult(null);
    }
    uploads.upload(files);
  }

  // Die ganze Seite nimmt Dateien an: Daneben öffnete der Browser sie sonst und das Programm wäre weg.
  const over = useFileDrop(upload);

  const first = result?.created[0];
  const setAside = result?.setAside ?? [];
  return (
    <>
      <section
        className={`tx1-throw ${over ? 'is-over' : ''} ${className}`}
        aria-label="Beleg reinwerfen"
      >
        <span className="tx1-orb tx1-orb-ok" aria-hidden>
          <PackageOpen className="h-6 w-6" strokeWidth={2.2} />
        </span>
        <div className="min-w-[13rem] flex-1">
          <p className="tx1-throw-title">{over ? 'Loslassen genügt' : 'Beleg reinwerfen'}</p>
          <p className="tx1-throw-text">
            Kassenbon, Rechnung, Quittung: fotografieren oder Datei hierher ziehen. Auch die Umsätze
            vom Konto (CSV aus dem Online-Banking). Mehr müssen Sie nicht tun.
          </p>
        </div>
        <div className="flex w-full flex-wrap gap-2 sm:w-auto">
          <button
            type="button"
            className="btn-primary tx1-btn-lg flex-1 sm:flex-none"
            disabled={uploading}
            onClick={() => cameraInput.current?.click()}
          >
            <Camera className="h-4 w-4" aria-hidden />
            {uploading ? 'Kommt an …' : 'Foto machen'}
          </button>
          <button
            type="button"
            className="btn-secondary tx1-btn-lg flex-1 sm:flex-none"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
          >
            <FolderOpen className="h-4 w-4" aria-hidden />
            Datei wählen
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          multiple
          hidden
          accept="application/pdf,application/xml,text/xml,text/csv,image/jpeg,image/png,image/webp,.pdf,.xml,.csv"
          onChange={(event) => {
            void upload([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />
        <input
          ref={cameraInput}
          type="file"
          hidden
          accept="image/*"
          capture="environment"
          onChange={(event) => {
            void upload([...(event.target.files ?? [])]);
            event.target.value = '';
          }}
        />

        {result ? (
          <p className="tx1-ask-notice w-full" role="status">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-[12rem] flex-1">{arrivedText(result, product)}</span>
            {first ? (
              <Link href={paths.assignmentItem(first.id)} className="tx1-ask-link shrink-0">
                Gleich erledigen
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ) : result.bank && result.bank.questions > 0 ? (
              <Link href={paths.assignment} className="tx1-ask-link shrink-0">
                Fragen ansehen
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ) : null}
            {/* Aussortiertes holt taxone nicht von selbst zurück; im Beleg steht „Zurückholen". */}
            {setAside.length > 0 ? (
              <Link
                href={setAside.length === 1 ? paths.inboundItem(setAside[0]!.id) : paths.inbound}
                className="tx1-ask-link w-full"
              >
                {setAside.length === 1 ? 'Ansehen und zurückholen' : 'Zu den Belegen'}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ) : null}
          </p>
        ) : null}
        {error ? (
          <div className="w-full">
            <ErrorNote message={error} />
          </div>
        ) : null}
        {waiting > 0 ? (
          <p className="tx1-throw-text w-full" role="status">
            {waiting === 1 ? 'Eine weitere Datei kommt' : `${waiting} weitere Dateien kommen`}{' '}
            gleich dazu.
          </p>
        ) : null}
      </section>

      {/* Über der ganzen Seite, außerhalb der Fläche (deren Einblenden verschiebt sie):
          Hineinziehen geht überall, nicht nur hier. */}
      {over ? (
        <div className="tx1-drop-page" aria-hidden>
          <p className="tx1-drop-page-label">
            {uploading ? 'Loslassen: Die Dateien kommen gleich dazu.' : 'Loslassen genügt'}
          </p>
        </div>
      ) : null}
    </>
  );
}
