import { describe, expect, it } from 'vitest';
import {
  BUNDLED_N8N_WORKFLOWS,
  bindN8nHeaderCredential,
  bindN8nSigningCredential,
  bundledTemplateMarker,
  bundledTemplateStatus,
  bundledWorkflowDescription,
  bundledWorkflowNeedsSigningCredential,
  DEFAULT_GWG_OFFICER_EMAIL,
  materializeBundledN8nWorkflow,
  parseBundledTemplateMarker,
  unresolvedBundledN8nPlaceholders,
} from '../bundled-workflows';

const VALUES = {
  taxtronikApiUrl: 'https://kanzlei.example.test',
  callbackKeyId: '00000000-0000-4000-8000-000000000010',
  smtpFrom: 'Kanzlei Test <kanzlei@example.test>',
  gwgOfficerEmail: 'gwg@example.test',
};

describe('gebündelte n8n-Workflows', () => {
  it('materialisiert alle nicht-geheimen Importwerte ohne Rest-Platzhalter', () => {
    for (const template of BUNDLED_N8N_WORKFLOWS) {
      const result = materializeBundledN8nWorkflow(template.workflow, VALUES);
      const serialized = JSON.stringify(result);

      expect(unresolvedBundledN8nPlaceholders(result), template.templateId).toEqual([]);
      expect(serialized, template.templateId).not.toContain('$vars');
      expect(serialized, template.templateId).not.toContain('$env');
    }
  });

  it('setzt API-URL und Callback-Key in callbackfähige Vorlagen ein', () => {
    for (const template of BUNDLED_N8N_WORKFLOWS.filter(
      (entry) => entry.callbackScopes.length > 0,
    )) {
      const result = materializeBundledN8nWorkflow(template.workflow, VALUES);
      const serialized = JSON.stringify(result);
      expect(serialized, template.templateId).toContain(VALUES.taxtronikApiUrl);
      expect(serialized, template.templateId).toContain(VALUES.callbackKeyId);
    }
  });

  it('mutiert die eingecheckten Vorlagen beim Materialisieren nicht', () => {
    const template = BUNDLED_N8N_WORKFLOWS.find(
      (entry) => entry.templateId === 'taxtronik.gwg-expiry-check',
    )!;
    const before = JSON.stringify(template.workflow);

    materializeBundledN8nWorkflow(template.workflow, VALUES);

    expect(JSON.stringify(template.workflow)).toBe(before);
    expect(before).toContain('__GWG_OFFICER_EMAIL__');
  });

  it('materialisiert einen sicheren GwG-Platzhalter und bindet nur Header-Auth-Nodes', () => {
    const template = BUNDLED_N8N_WORKFLOWS.find(
      (entry) => entry.templateId === 'taxtronik.gwg-expiry-check',
    )!;
    const materialized = materializeBundledN8nWorkflow(template.workflow, {
      ...VALUES,
      gwgOfficerEmail: DEFAULT_GWG_OFFICER_EMAIL,
    });
    const bound = bindN8nHeaderCredential(materialized, {
      id: 'credential-1',
      name: 'TaxTronik Rückkanal',
      type: 'httpHeaderAuth',
    });
    const serialized = JSON.stringify(bound);

    expect(serialized).toContain(DEFAULT_GWG_OFFICER_EMAIL);
    expect(serialized).toContain(
      '"httpHeaderAuth":{"id":"credential-1","name":"TaxTronik Rückkanal"}',
    );
    expect(JSON.stringify(template.workflow)).not.toContain('credential-1');
  });

  it('lässt Workflows ohne Header-Auth-Nodes beim Binden unverändert', () => {
    const template = BUNDLED_N8N_WORKFLOWS.find(
      (entry) => entry.templateId === 'taxtronik.connection-test',
    )!;
    const materialized = materializeBundledN8nWorkflow(template.workflow, VALUES);
    expect(
      bindN8nHeaderCredential(materialized, {
        id: 'credential-1',
        name: 'TaxTronik Rückkanal',
        type: 'httpHeaderAuth',
      }),
    ).toEqual(materialized);
  });
});

const SIGNING = { id: 'cred-sig', name: 'TaxTronik Outbound-Signatur c1', type: 'crypto' };
const nodesOf = (workflow: Record<string, unknown>) =>
  workflow['nodes'] as Array<{ type: string; credentials?: Record<string, unknown> }>;

describe('Signatur-Credential der Vorlagen', () => {
  it('braucht das Signatur-Credential genau bei den Vorlagen mit HMAC-Crypto-Node', () => {
    const needs = Object.fromEntries(
      BUNDLED_N8N_WORKFLOWS.map((template) => [
        template.templateId,
        bundledWorkflowNeedsSigningCredential(template),
      ]),
    );
    expect(needs).toEqual({
      'taxtronik.connection-test': true,
      'taxtronik.request-reminder': false,
      'taxtronik.gwg-expiry-check': false,
      'taxtronik.request-opened': true,
      'taxtronik.risk-research': true,
    });
    for (const template of BUNDLED_N8N_WORKFLOWS) {
      const hasHmacNode = nodesOf(template.workflow).some(
        (node) => node.type === 'n8n-nodes-base.crypto',
      );
      expect(hasHmacNode, template.templateId).toBe(
        bundledWorkflowNeedsSigningCredential(template),
      );
    }
  });

  it('bindet das Signatur-Credential an jeden HMAC-Crypto-Node und sonst an nichts', () => {
    for (const template of BUNDLED_N8N_WORKFLOWS) {
      const bound = bindN8nSigningCredential(
        materializeBundledN8nWorkflow(template.workflow, VALUES),
        SIGNING,
      );
      for (const node of nodesOf(bound)) {
        if (node.type === 'n8n-nodes-base.crypto') {
          expect(node.credentials, template.templateId).toEqual({
            crypto: { id: 'cred-sig', name: 'TaxTronik Outbound-Signatur c1' },
          });
        } else {
          expect(
            node.credentials?.['crypto'],
            `${template.templateId} ${node.type}`,
          ).toBeUndefined();
        }
      }
    }
  });

  it('überschreibt ein von der Kanzlei gesetztes Crypto-Credential nicht und ändert ohne Bindung nichts', () => {
    const own = {
      nodes: [
        {
          type: 'n8n-nodes-base.crypto',
          parameters: { action: 'hmac' },
          credentials: { crypto: { id: 'eigen', name: 'Eigen' } },
        },
        { type: 'n8n-nodes-base.crypto', parameters: { action: 'hash' } },
      ],
    };
    const bound = bindN8nSigningCredential(own, SIGNING);
    expect(nodesOf(bound)[0]?.credentials).toEqual({ crypto: { id: 'eigen', name: 'Eigen' } });
    expect(nodesOf(bound)[1]?.credentials).toBeUndefined();
    expect(bindN8nSigningCredential(own, null)).toBe(own);
  });
});

describe('Vorlagenkennung und Vorlagenstand', () => {
  const template = BUNDLED_N8N_WORKFLOWS[0]!;
  const workflowName = template.workflow['name'] as string;

  it('schreibt eine lesbare Kennung, die sich zurücklesen lässt', () => {
    expect(bundledTemplateMarker(template)).toBe(
      `TaxTronik-Vorlage ${template.templateId} Version ${template.version}`,
    );
    const description = bundledWorkflowDescription(template);
    expect(description).toContain(template.description);
    expect(parseBundledTemplateMarker(description)).toEqual({
      templateId: template.templateId,
      version: template.version,
    });
    expect(parseBundledTemplateMarker('eigene Notiz')).toBeNull();
    expect(parseBundledTemplateMarker(null)).toBeNull();
  });

  it('erkennt aktuelle, veraltete, unbekannte und eigene Workflows', () => {
    expect(
      bundledTemplateStatus({
        name: 'umbenannt',
        description: bundledWorkflowDescription(template),
      }),
    ).toMatchObject({
      templateId: template.templateId,
      state: 'current',
      importedVersion: template.version,
    });
    expect(
      bundledTemplateStatus({
        name: workflowName,
        description: `TaxTronik-Vorlage ${template.templateId} Version ${template.version - 1}`,
      }),
    ).toMatchObject({
      state: 'outdated',
      importedVersion: template.version - 1,
      currentVersion: template.version,
    });
    // Import vor Einführung der Kennung: nur der Name passt.
    expect(bundledTemplateStatus({ name: workflowName, description: null })).toMatchObject({
      templateId: template.templateId,
      state: 'unknown',
      importedVersion: null,
    });
    expect(bundledTemplateStatus({ name: 'Eigener Workflow', description: 'Notiz' })).toBeNull();
  });

  // Version 1 verschickte Betreff und Text mit wörtlichen {{ … }}.
  it.each(['taxtronik.request-reminder', 'taxtronik.gwg-expiry-check'])(
    '%s: ein Import der Version 1 gilt als veraltet',
    (templateId) => {
      expect(
        bundledTemplateStatus({
          name: 'umbenannt',
          description: `TaxTronik-Vorlage ${templateId} Version 1`,
        }),
      ).toMatchObject({ state: 'outdated', importedVersion: 1, currentVersion: 2 });
    },
  );
});
