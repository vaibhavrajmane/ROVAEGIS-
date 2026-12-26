import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production' || (Boolean(process.env.K_SERVICE) && process.env.NODE_ENV !== 'development');

function getApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === 'MY_GEMINI_API_KEY') return undefined;
  return key;
}

function getDecisionsClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getInteractionsClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function extractApiError(err: unknown): { status: number; message: string; code: string; hint?: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const statusMatch = (err as { status?: number })?.status;
  if (raw.includes('PERMISSION_DENIED') || raw.includes('API_KEY_INVALID') || statusMatch === 403 || statusMatch === 400) {
    return {
      status: statusMatch === 403 ? 403 : 400,
      code: raw.includes('PERMISSION_DENIED') ? 'PERMISSION_DENIED' : 'API_ERROR',
      message: raw,
      hint: 'Check your GEMINI_API_KEY configuration in Settings > Secrets. Note that gemini-4-carbon requires a billing-enabled API key.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || statusMatch === 429) {
    return {
      status: 429,
      code: 'RESOURCE_EXHAUSTED',
      message: raw,
      hint: 'Quota exceeded or paid model requires a billing-enabled API key in Settings > Secrets.',
    };
  }
  return {
    status: typeof statusMatch === 'number' && statusMatch >= 400 && statusMatch < 600 ? statusMatch : 500,
    code: 'INTERNAL_ERROR',
    message: raw,
  };
}

/**
 * Calibrated yes/no, classification, and rubric scoring via Gemini Decisions API (gemini-decision-2).
 * Zero output tokens — returns calibrated probabilities and confidence.
 */
app.post('/api/ai/triage', async (req: Request, res: Response) => {
  const apiKey = getApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
      code: 'MISSING_API_KEY',
      hint: 'Configure GEMINI_API_KEY in Settings > Secrets to enable calibrated Gemini Decision 2 triage.',
    });
    return;
  }

  const body = req.body ?? {};
  const entity = body.entity;
  const environment = body.environment;

  if (!entity || typeof entity !== 'object') {
    res.status(400).json({ error: 'Missing required `entity` payload object.' });
    return;
  }

  const serializedContext = [
    'AEGIS Ocean Sentinel 3D — Simulated Research Decision-Support Evaluation (not legal proof).',
    `Observation: ${JSON.stringify(entity)}`,
    environment ? `Local Water Field: ${JSON.stringify(environment)}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  try {
    const decisionsAi = getDecisionsClient(apiKey);
    const result = await decisionsAi.decisions.create({
      model: 'gemini-decision-2',
      input: [{ type: 'text', text: serializedContext }],
      questions: {
        requires_immediate_dispatch: {
          type: 'noul',
          instructions:
            'Does this marine observation warrant immediate human/surface-vessel response dispatch based on entanglement, oil toxicity, protected species jeopardy, or illegal gear indicators?',
          criteria: {
            true_description: 'Active ecological hazard, ghost net entanglement risk, acute oil plume, or distressed rare/injured wildlife.',
            false_description: 'Routine debris, healthy marine life, nominal water sample, or low-risk stationary object.',
          },
        },
        recommended_action: {
          type: 'choice',
          instructions: 'Select the primary recommended operational action for the ROV and surface support vessel.',
          criteria: {
            alert_wildlife_standoff: 'Protected rare species nearby; maintain safe standoff distance and log GPS passively.',
            collect_forensic_sample: 'Water quality anomaly or plume edge detected; prioritize spatial sampling marker.',
            deploy_oil_skimmer: 'Elevated oil_ppm hydrocarbon plume; engage ventral skimmer extraction.',
            execute_net_backtrack: 'Ghost net or trawler drop-net hazard; clear entanglement via stack backtracking.',
            monitor_only: 'Low-severity observation; continue autonomous patrol sweep.',
            veterinary_observation: 'Injured, lesion-positive, lethargic, or erratic fish specimen; maintain Target Focus Mode telemetry.',
          },
        },
        ecological_severity: {
          type: 'score',
          instructions: 'Rate the ecological severity of this observation on a 5-level linear marine impact rubric.',
          criteria: [
            'Level 0 — Nominal / Protected healthy baseline',
            'Level 1 — Minor localized debris or low-risk anomaly',
            'Level 2 — Moderate stress, turbidity elevation, or persistent plastic/waste',
            'Level 3 — Significant hazard (active drop-net, expanding plume, injured fauna)',
            'Level 4 — Critical acute threat (entangled rare species or severe toxic spill)',
          ],
        },
      },
    });

    if (!result.answers) {
      res.status(400).json({
        error: 'Decisions API returned no answers.',
        prompt_feedback: result.prompt_feedback ?? null,
      });
      return;
    }

    res.json({
      model: 'gemini-decision-2',
      evaluatedAt: new Date().toISOString(),
      answers: result.answers,
    });
  } catch (err) {
    const mapped = extractApiError(err);
    res.status(mapped.status).json({
      error: mapped.message,
      code: mapped.code,
      hint: mapped.hint,
    });
  }
});

/**
 * Deep mission reasoning & complex tactical analysis via gemini-4-carbon with thinking_level: "high".
 * Does NOT set max_output_tokens per specification.
 */
app.post('/api/ai/analyze', async (req: Request, res: Response) => {
  const apiKey = getApiKey();
  if (!apiKey) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server.',
      code: 'MISSING_API_KEY',
      hint: 'Configure a billing-enabled GEMINI_API_KEY in Settings > Secrets to enable gemini-4-carbon deep reasoning.',
    });
    return;
  }

  const { prompt, snapshot } = req.body ?? {};
  if (typeof prompt !== 'string' || !prompt.trim()) {
    res.status(400).json({ error: 'Prompt must be a non-empty string.' });
    return;
  }

  const boundedPrompt = prompt.trim().slice(0, 2000);
  const contextText = [
    'Live AEGIS Ocean Sentinel 3D Telemetry Snapshot (simulated for research/decision-support; not legal proof):',
    JSON.stringify(snapshot ?? {}, null, 2),
    '',
    `Operator Question: ${boundedPrompt}`,
  ].join('\n');

  try {
    const ai = getInteractionsClient(apiKey);
    const interaction = await ai.interactions.create({
      model: 'gemini-4-carbon',
      system_instruction:
        'You are the chief marine robotics mission analyst for AEGIS Ocean Sentinel 3D. Analyze telemetry, hydrodynamics, tether tension, water chemistry (pH, DO, turbidity, oil ppm), vessel AIS risk, boid kinematic health anomalies, and ghost-net clearance strategy. Be concise, rigorous, and cite exact numbers from the provided telemetry snapshot. Remind briefly when appropriate that AI outputs are simulated decision-support and not legal proof. Structure response clearly with immediate risk assessment, tactical plan, and confidence limits.',
      input: contextText,
      generation_config: {
        thinking_level: 'high',
      },
    });

    let fullOutput = '';
    const thoughts: string[] = [];

    for (const step of interaction.steps ?? []) {
      if (step.type === 'model_output') {
        for (const content of step.content ?? []) {
          if (content.type === 'text' && content.text) {
            fullOutput += content.text;
          }
        }
      } else if (step.type === 'thought') {
        const text = (step.summary ?? [])
          .filter((c): c is { type: 'text'; text: string } => c.type === 'text' && typeof c.text === 'string')
          .map((c) => c.text)
          .join('');
        if (text) thoughts.push(text);
      }
    }

    if (!fullOutput && interaction.output_text) {
      fullOutput = interaction.output_text;
    }

    res.json({
      model: 'gemini-4-carbon',
      thinkingLevel: 'high',
      interactionId: interaction.id,
      analysis: fullOutput,
      thoughtSummary: thoughts.join('\n\n'),
      evaluatedAt: new Date().toISOString(),
    });
  } catch (err) {
    const mapped = extractApiError(err);
    res.status(mapped.status).json({
      error: mapped.message,
      code: mapped.code,
      hint: mapped.hint,
    });
  }
});

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    aiConfigured: Boolean(getApiKey()),
  });
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`AEGIS Ocean Sentinel 3D server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
