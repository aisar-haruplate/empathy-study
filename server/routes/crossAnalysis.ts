import { Router, Request, Response } from 'express';
import { ThinkingLevel, Type } from '@google/genai';
import { ai, generateStructuredJsonWithFallback } from '../lib/geminiClient';
import { isHumanVerifiedRecord } from '../../src/lib/adkotmCopilot';
import {
  buildProductBriefPolaritySummary,
  scoreStatementHeuristic,
} from '../../src/lib/step4Sentiment';
import {
  buildHaruplateRdReport,
  type HaruplateRdReport,
} from '../../src/utils/rdReportBuilder';
import type {
  ADKOTMDimensionKey,
  SentimentPolarity,
  StatementPolarityMap,
  StatementPolarityResult,
  VerifiedCodedStatement,
} from '../../src/types';

export const crossAnalysisRouter = Router();
const router = crossAnalysisRouter;

// In-memory latest Step 4 polarity + canonical 6-section R&D report cache for GET /api/export/product-brief
let latestPolarityBriefSnapshot: ReturnType<typeof buildProductBriefPolaritySummary> | null = null;
let latestRdReportSnapshot: HaruplateRdReport | null = null;
const serverPolarityCache: StatementPolarityMap = {};

/**
 * MODULE 4: Cross-Analysis & Deep Analysis (Spending Power)
 */
router.post('/api/cross-analysis/spending-power', async (req: Request, res: Response) => {
  try {
    const { decodedRecords } = req.body;

    if (!Array.isArray(decodedRecords) || decodedRecords.length === 0) {
      return res.status(400).json({ error: 'Missing decodedRecords array' });
    }

    const analyses = decodedRecords.map((item: any) => {
      const dec = item.adkotmDecode;
      if (!dec) {
        return {
          recordId: item.id,
          fileName: item.fileName,
          spendingPowerTier: null,
          components: {
            D_demographic: null,
            FR_familyRole: null,
            RL_residentialLocation: null,
            age: null,
            gender: null,
            educationLevel: null,
            O_objects: null,
            T_time: null,
            M_metadata: null,
            PP_productsPurchased: null,
            PP1_brandPreferences: null,
            IL_interviewLocation: null,
          },
          justification: 'Not decoded yet (null)',
        };
      }

      const fr = dec.postAnalysisCodes?.FR || dec.demographic?.familyRole || null;
      const rl = dec.postAnalysisCodes?.RL || dec.demographic?.residentialLocation || dec.demographic?.residentialDistrict || null;
      const pp = dec.postAnalysisCodes?.PP || dec.objects?.productsPurchased || null;
      const pp1 = dec.postAnalysisCodes?.PP1 || dec.objects?.brandPreferences || null;
      const il = dec.postAnalysisCodes?.IL || dec.metadata?.interviewLocation || null;
      const timeContext = dec.time?.purchaseFrequency || dec.time?.purchaseTiming || null;
      const ageContext = dec.demographic?.age || null;
      const genderContext = dec.demographic?.gender || null;
      const eduContext = dec.demographic?.educationLevel || null;

      // Determine spending power strictly if evidence exists
      let tier: 'High' | 'Medium-High' | 'Medium' | 'Low' | null = null;
      let justification: string | null = null;

      const combinedText = `${rl || ''} ${pp || ''} ${pp1 || ''} ${il || ''}`.toLowerCase();

      if (!rl && !pp && !pp1 && !il) {
        tier = null;
        justification = 'Insufficient spending signals: Residential location, products, and venue were not mentioned (null).';
      } else {
        // High spending indicators: premium expat/upscale locations (Publika, Mont Kiara, Bangsar, BSC, Solaris) or specialty organic/imported brands
        if (
          combinedText.includes('publika') ||
          combinedText.includes('mont kiara') ||
          combinedText.includes('bangsar') ||
          combinedText.includes('organic') ||
          combinedText.includes('imported') ||
          combinedText.includes('karihome')
        ) {
          tier = 'High';
          justification = `High spending power indicated by residential/interview venue (${il || rl || 'Affluent area'}) and premium category selection (${pp || pp1 || 'Premium'}).`;
        } else if (
          combinedText.includes('nsk') ||
          combinedText.includes('brem mall') ||
          combinedText.includes('kepong') ||
          combinedText.includes('pasir gudang') ||
          combinedText.includes('hypermarket') ||
          combinedText.includes('wholesale')
        ) {
          tier = 'Medium';
          justification = `Medium / value-conscious spending indicated by hypermarket venue (${il || 'Brem Mall / NSK'}) and budget-conscious household basket (${pp || 'Value staple'}).`;
        } else if (pp || pp1 || rl || il) {
          tier = 'Medium-High';
          justification = `Moderate-to-high spending based on identified products (${pp || pp1 || 'Standard commercial brand'}) and location (${il || rl || 'Urban center'}).`;
        } else {
          tier = null;
          justification = 'No clear spending power indicators identified (null).';
        }
      }

      return {
        recordId: item.id,
        fileName: item.fileName,
        spendingPowerTier: tier,
        components: {
          D_demographic: fr, // Strictly Family Role (never fallback to residential location)
          FR_familyRole: fr,
          RL_residentialLocation: rl,
          age: ageContext,
          gender: genderContext,
          educationLevel: eduContext,
          O_objects: pp || pp1 || null,
          T_time: timeContext,
          M_metadata: il,
          PP_productsPurchased: pp,
          PP1_brandPreferences: pp1,
          IL_interviewLocation: il,
        },
        justification,
      };
    });

    return res.json({
      success: true,
      analyses,
      analyzedCount: analyses.length,
    });
  } catch (err: any) {
    console.error('Spending power cross analysis error:', err);
    return res.status(500).json({ error: err.message || 'Failed to compute spending power analysis' });
  }
});

/**
 * Generalized Cross-Analysis Formula Evaluation Engine
 * Evaluates any custom or preset qualitative formula (e.g. Spending Power, Gut Health Proactiveness, Brand Loyalty)
 */
router.post('/api/cross-analysis/evaluate', async (req: Request, res: Response) => {
  try {
    const { formula, decodedRecords } = req.body;
    if (!formula || !Array.isArray(decodedRecords)) {
      return res.status(400).json({ error: 'Missing formula or decodedRecords' });
    }

    const outputTiers: string[] =
      formula.outputTiers && formula.outputTiers.length > 0
        ? formula.outputTiers
        : ['High', 'Medium', 'Low'];

    const evaluations: any[] = [];

    for (const item of decodedRecords) {
      const dec = item.adkotmDecode;
      if (!dec) {
        evaluations.push({
          recordId: item.id,
          fileName: item.fileName,
          formulaId: formula.id,
          tier: null,
          components: {},
          justification: 'Not decoded yet (null)',
        });
        continue;
      }

      // Extract components based on formula dimensions & codes
      const components: Record<string, string | null> = {};
      const codes = (formula.analysisCodes || '')
        .split('+')
        .map((s: string) => s.trim().toUpperCase());

      // Check specific post-analysis codes
      if (dec.postAnalysisCodes) {
        codes.forEach((c: string) => {
          if (c in dec.postAnalysisCodes) {
            components[c] = (dec.postAnalysisCodes as any)[c] || null;
          }
        });
      }

      // Include dimension details requested
      const dims: string[] = formula.dimensions || ['D', 'O', 'T', 'M'];
      if (dims.includes('A')) {
        components['A_activities'] = dec.activities?.dailyRoutine || dec.activities?.foodPreparation || null;
      }
      if (dims.includes('D')) {
        const fr = dec.demographic?.familyRole || dec.postAnalysisCodes?.FR || null;
        const rl = dec.demographic?.residentialLocation || dec.demographic?.residentialDistrict || dec.postAnalysisCodes?.RL || null;
        const age = dec.demographic?.age || null;
        const gender = dec.demographic?.gender || null;
        const edu = dec.demographic?.educationLevel || null;

        components['FR_familyRole'] = fr;
        components['RL_residentialLocation'] = rl;
        components['age'] = age;
        components['gender'] = gender;
        components['educationLevel'] = edu;
        // Strictly family role for D_demographic (never fallback to residential location)
        components['D_demographic'] = fr;
        if (!components['RL']) components['RL'] = rl;
        if (!components['FR']) components['FR'] = fr;
      }
      if (dims.includes('K')) {
        components['K_knowledge'] = dec.knowledge?.awarenessOnGutHealth || null;
        if (!components['AW']) components['AW'] = dec.postAnalysisCodes?.AW || dec.knowledge?.awarenessOnGutHealth || null;
      }
      if (dims.includes('O')) {
        components['O_objects'] = dec.objects?.productsPurchased || dec.objects?.brandPreferences || null;
        if (!components['PP']) components['PP'] = dec.postAnalysisCodes?.PP || dec.objects?.productsPurchased || null;
        if (!components['PP1']) components['PP1'] = dec.postAnalysisCodes?.PP1 || dec.objects?.brandPreferences || null;
      }
      if (dims.includes('T')) {
        components['T_time'] = dec.time?.purchaseFrequency || dec.time?.consumptionFrequency || null;
      }
      if (dims.includes('M')) {
        components['M_metadata'] = dec.metadata?.interviewLocation || null;
        if (!components['IL']) components['IL'] = dec.postAnalysisCodes?.IL || dec.metadata?.interviewLocation || null;
      }

      // Strict null rule: check if any relevant data exists
      const nonNullEntries = Object.entries(components).filter(
        ([, v]) => v !== null && typeof v === 'string' && v.trim() !== ''
      );

      if (nonNullEntries.length === 0) {
        evaluations.push({
          recordId: item.id,
          fileName: item.fileName,
          formulaId: formula.id,
          tier: null,
          components,
          justification: 'Insufficient signals: Relevant variables for this formula were not mentioned in this interview (null).',
        });
        continue;
      }

      // Spending Power formula evaluation
      if (formula.id === 'spending_power') {
        const rl = components['RL'] || dec.demographic?.residentialLocation || null;
        const pp = components['PP'] || dec.objects?.productsPurchased || null;
        const pp1 = components['PP1'] || dec.objects?.brandPreferences || null;
        const il = components['IL'] || dec.metadata?.interviewLocation || null;
        const combined = `${rl || ''} ${pp || ''} ${pp1 || ''} ${il || ''}`.toLowerCase();

        let tier: string | null = 'Medium';
        let just = 'Medium tier based on standard consumer signals';
        if (
          combined.includes('publika') ||
          combined.includes('mont kiara') ||
          combined.includes('bangsar') ||
          combined.includes('karihome') ||
          combined.includes('organic') ||
          combined.includes('imported')
        ) {
          tier = 'High';
          just = `High tier indicated by location/venue (${il || rl || 'Affluent area'}) and premium selection (${pp || pp1 || 'Specialty product'}).`;
        } else if (
          combined.includes('nsk') ||
          combined.includes('brem mall') ||
          combined.includes('kepong') ||
          combined.includes('wholesale')
        ) {
          tier = 'Medium';
          just = `Medium tier indicated by hypermarket venue (${il || 'Brem Mall / NSK'}) and value-basket selection.`;
        } else if (pp || pp1 || rl || il) {
          tier = 'Medium-High';
          just = `Medium-High tier based on identified commercial brands (${pp || pp1}) in urban market.`;
        }

        evaluations.push({
          recordId: item.id,
          fileName: item.fileName,
          formulaId: formula.id,
          tier,
          components,
          justification: just,
        });
        continue;
      }

      // Gut Health Proactiveness evaluation (K + O + A)
      if (
        formula.id === 'gut_health_proactiveness' ||
        formula.name?.toLowerCase().includes('proactiveness') ||
        formula.name?.toLowerCase().includes('gut health')
      ) {
        const aw = components['AW'] || dec.knowledge?.awarenessOnGutHealth || '';
        const pp = components['PP'] || dec.objects?.productsPurchased || '';
        const combined = `${aw} ${pp}`.toLowerCase();

        let tier: string = outputTiers[outputTiers.length - 1] || 'Low';
        let just = 'Basic or emergent gut health awareness';

        if (
          combined.includes('probiotic') &&
          (combined.includes('regular') || combined.includes('daily') || combined.includes('digest') || pp.length > 3)
        ) {
          tier = outputTiers[0] || 'High';
          just = `High Proactiveness: demonstrates active probiotic understanding and routine dietary purchases (${pp || aw}).`;
        } else if (aw.length > 6 || pp.length > 6) {
          tier = outputTiers[1] || outputTiers[0] || 'Medium';
          just = `Moderate Proactiveness: exhibits gut health recognition with occasional category purchase (${aw || pp}).`;
        }

        evaluations.push({
          recordId: item.id,
          fileName: item.fileName,
          formulaId: formula.id,
          tier,
          components,
          justification: just,
        });
        continue;
      }

      // Brand Loyalty vs Sensitivity evaluation (O + T + M)
      if (
        formula.id === 'brand_loyalty' ||
        formula.name?.toLowerCase().includes('loyalty') ||
        formula.name?.toLowerCase().includes('brand')
      ) {
        const pp1 = components['PP1'] || dec.objects?.brandPreferences || '';
        const freq = components['T_time'] || dec.time?.purchaseFrequency || '';
        const il = components['IL'] || dec.metadata?.interviewLocation || '';
        const combined = `${pp1} ${freq} ${il}`.toLowerCase();

        let tier: string = outputTiers[outputTiers.length - 1] || 'Low';
        let just = 'General brand awareness';

        if (pp1 && pp1.length > 2 && (combined.includes('always') || combined.includes('only') || combined.includes('yakult') || combined.includes('karihome'))) {
          tier = outputTiers[0] || 'High';
          just = `Strong Brand Loyalty: committed to designated brand (${pp1}) with routine repurchase.`;
        } else if (pp1) {
          tier = outputTiers[1] || outputTiers[0] || 'Medium';
          just = `Moderate Brand Preference: named preferred brand (${pp1}) alongside multi-retail options.`;
        }

        evaluations.push({
          recordId: item.id,
          fileName: item.fileName,
          formulaId: formula.id,
          tier,
          components,
          justification: just,
        });
        continue;
      }

      // Generic custom qualitative formula: assign tier based on empirical signal strength
      const tierIndex = Math.min(
        nonNullEntries.length >= 3 ? 0 : nonNullEntries.length === 2 ? 1 : outputTiers.length - 1,
        outputTiers.length - 1
      );
      const assignedTier = outputTiers[tierIndex];
      const signalSummary = nonNullEntries.map(([k, v]) => `${k}: ${v}`).join('; ');

      evaluations.push({
        recordId: item.id,
        fileName: item.fileName,
        formulaId: formula.id,
        tier: assignedTier,
        components,
        justification: `Qualitative evaluation for ${formula.name} [${formula.code}]: Evidence captured in ${signalSummary}.`,
      });
    }

    return res.json({
      success: true,
      evaluations,
      analyzedCount: evaluations.length,
    });
  } catch (err: any) {
    console.error('Cross-analysis evaluation error:', err);
    return res.status(500).json({ error: err.message || 'Failed to evaluate cross-analysis formula' });
  }
});

/**
 * Transcribe / process text document or interview notes using gemini-3.8-flash

 */
router.post('/api/analytics/empathy-summary', (req: Request, res: Response) => {
  try {
    const { records = [] } = req.body;
    const eligibleRecords = Array.isArray(records) ? records.filter((r: any) => isHumanVerifiedRecord(r)) : [];

    // 1. Demographic aggregation
    const ageBuckets: Record<string, number> = {
      '20-29': 0,
      '30-39': 0,
      '40-49': 0,
      '50-59': 0,
      '60+ (Elderly)': 0,
      'Not Stated': 0,
    };

    const districtCounts: Record<string, number> = {};
    const educationCounts: Record<string, number> = {};
    const spendingCounts: Record<string, number> = {
      High: 0,
      'Medium-High': 0,
      Medium: 0,
      Low: 0,
      Unclassified: 0,
    };

    // 2. Gut Health Awareness segmented for Mummy vs Elderly
    const awarenessSegmented = {
      mummy: { total: 0, aware: 0, notAware: 0, unstated: 0 },
      elderly: { total: 0, aware: 0, notAware: 0, unstated: 0 },
      dadAndOther: { total: 0, aware: 0, notAware: 0, unstated: 0 },
    };

    // 3. Understanding themes & quotes
    const understandings: { role: string; location: string; text: string }[] = [];

    // 4. Solutions to solve gut / digestive problems
    const solutionCounts: Record<string, number> = {
      'Cultivated Milk / Probiotics (Yakult, Vitagen)': 0,
      'High-Fiber Fruits & Diet (Papaya, Banana, Warm Water)': 0,
      'Nutritional Supplements / Enzymes': 0,
      'Pediatrician / Clinic Medical Visit': 0,
      'Switch Milk Formula': 0,
      'Traditional Herbal Remedy': 0,
      'Other / Unspecified': 0,
    };

    // 5. Products Purchased: Supplements vs Food Products
    const supplementMap: Record<string, number> = {};
    const foodProductMap: Record<string, number> = {};
    let totalSupplementsCount = 0;
    let totalFoodProductsCount = 0;

    eligibleRecords.forEach((item: any) => {
      const dec = item.adkotmDecode;
      const demo = dec?.demographic;
      const role = (demo?.familyRole || dec?.postAnalysisCodes?.FR || '').trim().toLowerCase();
      const loc = demo?.residentialLocation || dec?.postAnalysisCodes?.RL || item.sessionLocation || 'Klang Valley';
      const spendingTier = item.spendingPower?.spendingPowerTier || 'Unclassified';

      // Spending power
      if (spendingTier in spendingCounts) {
        spendingCounts[spendingTier]++;
      } else {
        spendingCounts['Unclassified']++;
      }

      // Age categorization
      const ageStr = (demo?.age || '').toLowerCase();
      if (role.includes('elderly') || ageStr.includes('60') || ageStr.includes('65') || ageStr.includes('70') || ageStr.includes('elderly')) {
        ageBuckets['60+ (Elderly)']++;
      } else if (ageStr.includes('20') || ageStr.includes('25') || ageStr.includes('28') || ageStr.includes('29')) {
        ageBuckets['20-29']++;
      } else if (ageStr.includes('30') || ageStr.includes('32') || ageStr.includes('35') || ageStr.includes('38') || ageStr.includes('39')) {
        ageBuckets['30-39']++;
      } else if (ageStr.includes('40') || ageStr.includes('45') || ageStr.includes('48')) {
        ageBuckets['40-49']++;
      } else if (ageStr.includes('50') || ageStr.includes('55')) {
        ageBuckets['50-59']++;
      } else if (ageStr) {
        ageBuckets['30-39']++; // Default inferred adult bracket if specified but unbucketed
      } else {
        ageBuckets['Not Stated']++;
      }

      // District
      const district = (demo?.residentialDistrict || demo?.residentialLocation || dec?.postAnalysisCodes?.RL || 'Unspecified').trim();
      if (district && district !== 'null') {
        districtCounts[district] = (districtCounts[district] || 0) + 1;
      }

      // Education Level
      const edu = (demo?.educationLevel || 'Not Stated').trim();
      educationCounts[edu] = (educationCounts[edu] || 0) + 1;

      // Gut Health Awareness segmentation
      const awText = dec?.knowledge?.awarenessOnGutHealth || dec?.postAnalysisCodes?.AW || '';
      const awLevel = dec?.knowledge?.awarenessLevel || (
        awText.toLowerCase().includes('aware') || awText.toLowerCase().includes('probiotic') || awText.toLowerCase().includes('good bacteria') || awText.toLowerCase().includes('regular')
          ? 'Aware'
          : awText.toLowerCase().includes('not aware') || awText.toLowerCase().includes('never heard') || awText.toLowerCase().includes('don\'t know')
          ? 'Not Aware'
          : null
      );

      const targetSegment = role.includes('mum') || role.includes('mother')
        ? awarenessSegmented.mummy
        : role.includes('elderly') || role.includes('grand')
        ? awarenessSegmented.elderly
        : awarenessSegmented.dadAndOther;

      targetSegment.total++;
      if (awLevel === 'Aware') {
        targetSegment.aware++;
      } else if (awLevel === 'Not Aware') {
        targetSegment.notAware++;
      } else {
        targetSegment.unstated++;
      }

      // Understanding
      const understandText = dec?.knowledge?.understandingSummary || dec?.knowledge?.awarenessOnGutHealth || '';
      if (understandText && understandText.length > 5) {
        understandings.push({
          role: demo?.familyRole || 'Participant',
          location: loc,
          text: understandText,
        });
      }

      // Solutions to gut problems
      const actions: string[] = dec?.objects?.actionsToSolve || [];
      if (Array.isArray(actions) && actions.length > 0) {
        actions.forEach((act) => {
          const lower = act.toLowerCase();
          if (lower.includes('yakult') || lower.includes('vitagen') || lower.includes('probiotic') || lower.includes('cultivated milk')) {
            solutionCounts['Cultivated Milk / Probiotics (Yakult, Vitagen)']++;
          } else if (lower.includes('fruit') || lower.includes('papaya') || lower.includes('banana') || lower.includes('water') || lower.includes('fiber')) {
            solutionCounts['High-Fiber Fruits & Diet (Papaya, Banana, Warm Water)']++;
          } else if (lower.includes('supplement') || lower.includes('enzyme') || lower.includes('powder') || lower.includes('tablet')) {
            solutionCounts['Nutritional Supplements / Enzymes']++;
          } else if (lower.includes('doctor') || lower.includes('clinic') || lower.includes('pediatrician') || lower.includes('hospital')) {
            solutionCounts['Pediatrician / Clinic Medical Visit']++;
          } else if (lower.includes('formula') || lower.includes('milk')) {
            solutionCounts['Switch Milk Formula']++;
          } else if (lower.includes('herb') || lower.includes('traditional') || lower.includes('chinese medicine')) {
            solutionCounts['Traditional Herbal Remedy']++;
          } else {
            solutionCounts['Other / Unspecified']++;
          }
        });
      }

      // Supplements vs Food Products
      const supps: string[] = dec?.objects?.supplementProducts || [];
      if (Array.isArray(supps)) {
        supps.forEach((s) => {
          supplementMap[s] = (supplementMap[s] || 0) + 1;
          totalSupplementsCount++;
        });
      }

      const foods: string[] = dec?.objects?.foodProducts || [];
      if (Array.isArray(foods)) {
        foods.forEach((f) => {
          foodProductMap[f] = (foodProductMap[f] || 0) + 1;
          totalFoodProductsCount++;
        });
      }

      // Fallback from productsPurchased if explicit arrays weren't filled
      const rawProducts = dec?.objects?.productsPurchased || dec?.postAnalysisCodes?.PP || '';
      if (rawProducts && supps.length === 0 && foods.length === 0) {
        const lower = rawProducts.toLowerCase();
        if (lower.includes('supplement') || lower.includes('enzyme') || lower.includes('powder')) {
          supplementMap['Supplements / Enzymes'] = (supplementMap['Supplements / Enzymes'] || 0) + 1;
          totalSupplementsCount++;
        }
        if (lower.includes('yakult') || lower.includes('vitagen') || lower.includes('milk') || lower.includes('yogurt') || lower.includes('drink')) {
          foodProductMap['Cultivated Milk & Dairy'] = (foodProductMap['Cultivated Milk & Dairy'] || 0) + 1;
          totalFoodProductsCount++;
        }
      }
    });

    return res.json({
      success: true,
      totalParticipants: eligibleRecords.length,
      demographics: {
        ageDistribution: Object.entries(ageBuckets).map(([label, value]) => ({ label, value })),
        districtDistribution: Object.entries(districtCounts).map(([label, value]) => ({ label, value })),
        educationDistribution: Object.entries(educationCounts).map(([label, value]) => ({ label, value })),
        spendingPowerDistribution: Object.entries(spendingCounts).map(([label, value]) => ({ label, value })),
      },
      gutHealthAwareness: {
        segmented: awarenessSegmented,
        mummyAwarenessRate: awarenessSegmented.mummy.total > 0
          ? Math.round((awarenessSegmented.mummy.aware / awarenessSegmented.mummy.total) * 100)
          : 0,
        elderlyAwarenessRate: awarenessSegmented.elderly.total > 0
          ? Math.round((awarenessSegmented.elderly.aware / awarenessSegmented.elderly.total) * 100)
          : 0,
      },
      understandings: understandings.slice(0, 15),
      solutions: Object.entries(solutionCounts)
        .filter(([, v]) => v > 0)
        .map(([label, value]) => ({ label, value })),
      productsPurchased: {
        totalSupplementsCount,
        totalFoodProductsCount,
        ratio: {
          supplements: totalSupplementsCount,
          foodProducts: totalFoodProductsCount,
        },
        topSupplements: Object.entries(supplementMap).map(([name, count]) => ({ name, count })),
        topFoods: Object.entries(foodProductMap).map(([name, count]) => ({ name, count })),
      },
    });
  } catch (err: any) {
    console.error('Empathy summary error:', err);
    return res.status(500).json({ error: err.message || 'Failed to compute empathy summary' });
  }
});

/**
 * MODULE 4: Single-Pass Batched Sentiment & Polarity Analysis (Verified Step 3 ADKOTM Quotes Only)
 * Uses gemini-3.5-flash-lite (ThinkingLevel.MINIMAL) with model-aware fallback safety for gemini-4-hydrogen.
 */
router.post('/api/cross-analysis/sentiment', async (req: Request, res: Response) => {
  try {
    const rawStatements = Array.isArray(req.body?.statements) ? req.body.statements : [];
    const verifiedRecords = Array.isArray(req.body?.records) ? req.body.records : [];

    if (rawStatements.length === 0) {
      return res.json({
        success: true,
        results: {},
        scoredCount: 0,
        source: 'empty',
      });
    }

    const statements: VerifiedCodedStatement[] = rawStatements
      .filter((q: any) => q && typeof q.quoteId === 'string' && typeof q.statement === 'string')
      .slice(0, 450)
      .map((q: any) => ({
        quoteId: String(q.quoteId),
        recordId: String(q.recordId || ''),
        respondent: String(q.respondent || ''),
        participantRole: q.participantRole ? String(q.participantRole) : null,
        householdContext: q.householdContext ? String(q.householdContext) : null,
        dimension: (['A', 'D', 'K', 'O', 'T', 'M'].includes(String(q.dimension))
          ? String(q.dimension)
          : 'O') as ADKOTMDimensionKey,
        code: String(q.code || q.dimension || 'O'),
        subCode: String(q.subCode || ''),
        statement: String(q.statement).slice(0, 320),
        products: Array.isArray(q.products) ? q.products : [],
        brands: Array.isArray(q.brands) ? q.brands : [],
      }));

    // Return cached items immediately and only send uncached quoteIds to Gemini
    const results: StatementPolarityMap = {};
    const pending: VerifiedCodedStatement[] = [];
    for (const stmt of statements) {
      const cached = serverPolarityCache[stmt.quoteId];
      if (cached && cached.source === 'gemini') {
        results[stmt.quoteId] = cached;
      } else {
        pending.push(stmt);
      }
    }

    let sourceUsed: 'gemini' | 'heuristic' | 'cache' = pending.length === 0 ? 'cache' : 'heuristic';

    if (pending.length > 0 && process.env.GEMINI_API_KEY) {
      const compactLines = pending
        .map((s, idx) => {
          const roleCtx = [s.participantRole, s.householdContext].filter(Boolean).join(' · ');
          const roleTag = roleCtx ? ` [Speaker: ${roleCtx}]` : '';
          return `${idx + 1}. [${s.quoteId}] (${s.dimension} / ${s.subCode || s.code})${roleTag}: ${s.statement}`;
        })
        .join('\n');

      const prompt = `You are an R&D consumer research analyst for HaruPlate Malaysia (pediatric gut health & functional foods for Malaysian parents).
Classify EACH verified ADKOTM interview statement below into a polarity and a concise 2-4 word plain-English driverNote.

HARUPLATE CALIBRATION RULES:
- "Positive": Parent trust, child willingness or enjoyment, perceived health/gut benefits, clean-label preference (e.g., no added sugar, no artificial sweetener, natural ingredients), convenient routine fit, repeat purchase trust.
- "Negative": Child taste/texture refusal, digestive or immunity complaints (constipation, bloating, weak immunity), picky eating struggles, price objections, sugar/ingredient/preservative concerns, skepticism or stopped buying.
- "Neutral": Factual demographics (D: age, family role, residence), baseline routines or timing (T: frequency/schedule without emotion), neutral purchase venues (M/IL) without emotional polarity.

RULES:
- Return one entry for EVERY input quoteId.
- driverNote MUST be 2-4 words in plain English (e.g., "no artificial sweetener", "kids enjoy taste", "picky eating friction", "daily routine context", "sugar concern barrier").
- Never omit a quoteId.

STATEMENTS TO CLASSIFY (${pending.length}):
${compactLines}`;

      const responseSchema = {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                quoteId: { type: Type.STRING },
                polarity: { type: Type.STRING, enum: ['Positive', 'Neutral', 'Negative'] },
                driverNote: { type: Type.STRING },
              },
              required: ['quoteId', 'polarity', 'driverNote'],
            },
          },
        },
        required: ['items'],
      };

      try {
        const parsed = await generateStructuredJsonWithFallback(prompt, responseSchema, {
          thinkingLevel: ThinkingLevel.MINIMAL,
          timeoutMs: 25_000,
          maxOutputTokens: 8192,
        });

        const returnedItems = Array.isArray(parsed?.items) ? parsed.items : [];
        const byId = new Map<string, { polarity: SentimentPolarity; driverNote: string }>();

        for (const item of returnedItems) {
          const qid = String(item?.quoteId || '').trim();
          const rawPol = String(item?.polarity || '').trim();
          const polarity: SentimentPolarity =
            rawPol === 'Positive' || rawPol === 'Negative' || rawPol === 'Neutral'
              ? rawPol
              : 'Neutral';
          const driverNote = String(item?.driverNote || '')
            .trim()
            .replace(/^["']|["']$/g, '')
            .slice(0, 48);
          if (qid) {
            byId.set(qid, { polarity, driverNote: driverNote || 'coded statement signal' });
          }
        }

        if (byId.size > 0) {
          sourceUsed = 'gemini';
        }

        for (const stmt of pending) {
          const hit = byId.get(stmt.quoteId);
          const resolved: StatementPolarityResult = hit
            ? {
                quoteId: stmt.quoteId,
                polarity: hit.polarity,
                driverNote: hit.driverNote,
                source: 'gemini',
                modelUsed: 'gemini-3.5-flash-lite',
              }
            : scoreStatementHeuristic(stmt);

          results[stmt.quoteId] = resolved;
          serverPolarityCache[stmt.quoteId] = resolved;
        }
      } catch (aiErr: any) {
        console.warn('[Step 4 Sentiment] Gemini batch call fell back to calibrated heuristic:', aiErr?.message || aiErr);
        for (const stmt of pending) {
          const fallback = scoreStatementHeuristic(stmt);
          results[stmt.quoteId] = fallback;
        }
      }
    } else if (pending.length > 0) {
      for (const stmt of pending) {
        results[stmt.quoteId] = scoreStatementHeuristic(stmt);
      }
    }

    if (verifiedRecords.length > 0) {
      const mergedPolarity = {
        ...serverPolarityCache,
        ...results,
      };
      latestPolarityBriefSnapshot = buildProductBriefPolaritySummary(verifiedRecords, mergedPolarity);
      latestRdReportSnapshot = buildHaruplateRdReport({
        records: verifiedRecords,
        polarityMap: mergedPolarity,
      });
    }

    return res.json({
      success: true,
      results,
      scoredCount: Object.keys(results).length,
      source: sourceUsed,
    });
  } catch (err: any) {
    console.error('Step 4 sentiment polarity error:', err);
    return res.status(500).json({ error: err.message || 'Failed to compute sentiment polarity' });
  }
});

/**
 * MODULE 4: Canonical R&D Product Brief Bridge (GET / POST)
 * Returns the canonical 6-section `HaruplateRdReport` (`schemaVersion: "haruplate-rd-v1"`)
 * alongside `polaritySummary` for R&D Studio ingestion.
 */
router.get('/api/export/product-brief', (_req: Request, res: Response) => {
  const rdReport =
    latestRdReportSnapshot ||
    buildHaruplateRdReport({ records: [] });

  return res.json({
    success: true,
    generatedAt: rdReport.generatedAt,
    schemaVersion: rdReport.schemaVersion,
    rdReport,
    polaritySummary: latestPolarityBriefSnapshot || {
      overall: {
        verifiedInterviews: 0,
        totalStatements: 0,
        positiveCount: 0,
        neutralCount: 0,
        negativeCount: 0,
        positivePct: 0,
        neutralPct: 0,
        negativePct: 0,
        netScore: 0,
      },
      topPositiveDriver: null,
      topNegativeFriction: null,
      byCategory: [],
      byParticipantRole: [],
      byProductBrand: [],
      topPositiveDrivers: [],
      topNegativeFrictions: [],
      statements: [],
    },
  });
});

router.post('/api/export/product-brief', (req: Request, res: Response) => {
  try {
    const records = Array.isArray(req.body?.records) ? req.body.records : [];
    const formulas = Array.isArray(req.body?.formulas) ? req.body.formulas : undefined;
    const activeFormula = req.body?.activeFormula || undefined;
    const clientMap: StatementPolarityMap =
      req.body?.polarityMap && typeof req.body.polarityMap === 'object'
        ? req.body.polarityMap
        : {};
    const mergedMap: StatementPolarityMap = { ...serverPolarityCache, ...clientMap };
    const summary = buildProductBriefPolaritySummary(records, mergedMap);
    const rdReport = buildHaruplateRdReport({
      records,
      formulas,
      activeFormula,
      polarityMap: mergedMap,
    });
    latestPolarityBriefSnapshot = summary;
    latestRdReportSnapshot = rdReport;

    return res.json({
      success: true,
      generatedAt: rdReport.generatedAt,
      schemaVersion: rdReport.schemaVersion,
      rdReport,
      polaritySummary: summary,
    });
  } catch (err: any) {
    console.error('Product brief export error:', err);
    return res.status(500).json({ error: err.message || 'Failed to build product brief summary' });
  }
});
