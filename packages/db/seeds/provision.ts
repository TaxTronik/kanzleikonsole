// =============================================================================
// Production-Provisionierung — legt GENAU die Grundausstattung einer neuen
// Installation an: Tenant, Default-Dokumenttypen, ein Admin-Konto.
// KEINE Demodaten (kein Testmandant, kein Portal-Kontakt, keine Anforderung).
// Läuft bewusst auch — und gerade — mit NODE_ENV=production.
//
// Aufruf auf dem Server über die CLI, solange es keine Mitarbeiter gibt:
//   TENANT_NAME="Kanzlei Beispiel" ADMIN_EMAIL="admin@kanzlei-beispiel.de" \
//     ./taxtronik deploy
// Aus einem Checkout nach den Migrationen: pnpm --filter @taxtronik/db provision
//
// Optional:
//   TENANT_SLUG     (Default: 'default' — Login-Feld „Kanzlei")
//   ADMIN_PASSWORD  (min. 12 Zeichen; sonst zufällig generiert)
//   ADMIN_CREDENTIALS_PATH (Default: .admin-credentials.txt im Aufruf-Root)
//   ADMIN_CREDENTIALS_ANZEIGE (Ort in der Meldung, wenn der Aufrufer die Datei verschiebt)
//
// Schutz: Hat der Tenant bereits Mitarbeiter, bricht das Skript ab — eine
// laufende Installation wird nie still verändert (kein Passwort-Reset, keine
// Zweit-Admins durch erneutes Ausführen). Benutzerpflege danach in der App.
// =============================================================================

import { PrismaClient } from '../src/prisma-client';
import { hashPassword } from '@taxtronik/crypto/password-hash';
import { createPostgresAdapter, requireDatabaseUrl } from '../src/prisma-adapter';
import {
  displayedCredentialsPath,
  ensureDefaultDocumentTypes,
  generateAdminPassword,
  writeAdminCredentials,
} from './lib';

const prisma = new PrismaClient({
  adapter: createPostgresAdapter(requireDatabaseUrl(process.env['DATABASE_URL'], 'DATABASE_URL')),
});

function fail(msg: string): never {
  console.error(`[provision] FATAL: ${msg}`);
  process.exit(1);
}

async function main() {
  const tenantName = process.env['TENANT_NAME']?.trim();
  const adminEmail = process.env['ADMIN_EMAIL']?.trim().toLowerCase();
  const slug = (process.env['TENANT_SLUG']?.trim() || 'default').toLowerCase();
  const explicitPasswordRaw = process.env['ADMIN_PASSWORD'];
  const explicitPassword =
    explicitPasswordRaw && explicitPasswordRaw.trim() ? explicitPasswordRaw : undefined;

  if (!tenantName)
    fail('TENANT_NAME fehlt (Name der Instanz; erscheint in Texten und E-Mails an Mandantinnen).');
  if (!adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adminEmail)) {
    fail('ADMIN_EMAIL fehlt oder ist keine gültige E-Mail-Adresse.');
  }
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) {
    fail(`TENANT_SLUG '${slug}' ist ungültig (a-z, 0-9, Bindestrich).`);
  }
  if (explicitPassword !== undefined && explicitPassword.length < 12) {
    fail('ADMIN_PASSWORD muss mindestens 12 Zeichen haben.');
  }

  console.log(`[provision] Tenant '${tenantName}' (slug: ${slug}) …`);

  let tenant = await prisma.tenant.findUnique({ where: { slug } });
  if (tenant) {
    const staffCount = await prisma.staffUser.count({ where: { tenantId: tenant.id } });
    if (staffCount > 0) {
      fail(
        `Tenant '${slug}' existiert bereits mit ${staffCount} Mitarbeiter-Konto/Konten — ` +
          'Installation ist schon provisioniert. Benutzer bitte in der App verwalten ' +
          '(Administration → Benutzer).',
      );
    }
    console.log('[provision] Tenant existiert (ohne Mitarbeiter) — wird weiterverwendet.');
  } else {
    tenant = await prisma.tenant.create({ data: { slug, name: tenantName } });
    console.log(`[provision] Tenant angelegt: ${tenant.id}`);
  }

  await ensureDefaultDocumentTypes(prisma, tenant.id);

  const adminPassword = explicitPassword ?? generateAdminPassword();
  const passwordHash = await hashPassword(adminPassword);

  const admin = await prisma.staffUser.create({
    data: {
      tenantId: tenant.id,
      email: adminEmail,
      fullName: 'Administrator',
      passwordHash,
      active: true,
      roles: { create: [{ role: 'ADMIN' }] },
    },
  });
  console.log(`[provision] Admin-Konto angelegt: ${admin.email}`);

  const credPath = displayedCredentialsPath(writeAdminCredentials(adminEmail, adminPassword));
  if (!explicitPassword) {
    console.log('');
    console.log('  ============================================================');
    console.log('  Initiales Admin-Passwort (NUR diesmal sichtbar):');
    console.log(`    ${adminPassword}`);
    console.log(`  Auch gespeichert in: ${credPath} (chmod 600)`);
    console.log('  Nach dem ersten Login + TOTP-Setup die Datei sicher löschen.');
    console.log('  ============================================================');
    console.log('');
  } else {
    console.log(
      `  Admin-Passwort aus $ADMIN_PASSWORD uebernommen und gespeichert in: ${credPath} (chmod 600).`,
    );
  }

  console.log('[provision] Fertig — keine Demodaten angelegt.');
  console.log(`  Login: ${adminEmail} (Kanzlei-Feld: '${slug}')`);
  console.log('  TOTP wird beim ersten Login eingerichtet (Pflicht).');
}

main()
  .catch((e) => {
    console.error('[provision] Fehler:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
