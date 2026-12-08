/**
 * @NApiVersion 2.1
 * @NModuleScope SameAccount
 *
 * jj_cm_qa_approval.js
 * Common module: QA pending list, validations, approval and recheck processing.
 */
define(['N/search', 'N/record', 'N/runtime', 'N/log', 'N/format'],
(search, record, runtime, log, format) => {

    /* ------------------------------------------------------------------
     * CONFIG - fill every empty value before deployment
     * ------------------------------------------------------------------ */
    const CFG = {
        REC: {
            IRQA: 'customrecord_jj_irqa',
            QC: 'customrecord_jj_irqa_qc',
            QCD: 'customrecord_jj_irqa_qcd'
        },
        // internal IDs of the QC Status list values (QC Detail status: Pending, In Grading, Completed)
        QCD_STATUS: { IN_GRADING: '10', COMPLETED: '11' },
        QC_STATUS: { COMPLETED: '11' },
        IRQA_STATUS: { COMPLETED: '8' },
        STAGE: { QA_BIN: '8' },
        // roles allowed to use the QA Suitelet
        QA_ROLES: [3],
        // bins (internal IDs) used for inventory movements
        BINS: { QA: '', APPROVED: '', CONDITIONAL: '', REJECTED: '', RECHECK: '' },
        // inventory status (internal IDs); leave '' if not used
        INV_STATUS: { APPROVED: '', CONDITIONAL: '', REJECTED: '', RECHECK: '' },
        // field holding the QA approval / recheck transaction reference on QC Detail (no such field in the record - leave '' to skip)
        QCD_QA_TX_FIELD: 'customrecord_jj_qc_completed',
        // QC Completed checkbox on QC Detail
        QCD_COMPLETED_FIELD: 'custrecord_jj_qc_completed'
    };

    const F = {
        QCD: (n) => 'custrecord_jj_qcd_' + n,
        QC: (n) => 'custrecord_jj_qc_' + n,
        IRQA: (n) => 'custrecord_jj_irqa_' + n
    };

    const DECISION = { APPROVE: 'approve', RECHECK: 'recheck' };

    const num = (v) => parseFloat(v) || 0;

    /* ------------------------------------------------------------------
     * Config guard - fail early with a clear message instead of sending
     * empty values to NetSuite (which raises the invalid-filter error)
     * ------------------------------------------------------------------ */
    const requireCfg = (pairs) => {
        const missing = pairs
            .filter((p) => !p[1] || (Array.isArray(p[1]) && !p[1].length))
            .map((p) => p[0]);
        if (missing.length) {
            throw new Error('QA configuration is incomplete. Set these values in CFG (jj_cm_qa_approval.js): ' + missing.join(', '));
        }
    };

    const requireListCfg = () => requireCfg([
        ['QCD_STATUS.IN_GRADING', CFG.QCD_STATUS.IN_GRADING],
        ['STAGE.QA_BIN', CFG.STAGE.QA_BIN]
    ]);

    const requireProcessCfg = (decision) => {
        const pairs = [
            ['QCD_STATUS.IN_GRADING', CFG.QCD_STATUS.IN_GRADING],
            ['STAGE.QA_BIN', CFG.STAGE.QA_BIN],
            ['BINS.QA', CFG.BINS.QA]
        ];
        if (decision === DECISION.APPROVE) {
            pairs.push(
                ['QCD_STATUS.COMPLETED', CFG.QCD_STATUS.COMPLETED],
                ['QC_STATUS.COMPLETED', CFG.QC_STATUS.COMPLETED],
                ['IRQA_STATUS.CLOSED', CFG.IRQA_STATUS.CLOSED],
                ['BINS.APPROVED', CFG.BINS.APPROVED],
                ['BINS.CONDITIONAL', CFG.BINS.CONDITIONAL],
                ['BINS.REJECTED', CFG.BINS.REJECTED]
            );
        } else {
            pairs.push(['BINS.RECHECK', CFG.BINS.RECHECK]);
        }
        requireCfg(pairs);
    };

    /* ------------------------------------------------------------------
     * Access
     * ------------------------------------------------------------------ */
    const isAuthorized = () => {
        const role = String(runtime.getCurrentUser().role);
        return CFG.QA_ROLES.map(String).indexOf(role) > -1;
    };

    /* ------------------------------------------------------------------
     * Pending list
     * ------------------------------------------------------------------ */
    const getPending = (flt) => {
        requireListCfg();
        flt = flt || {};
        const filters = [
    ['isinactive', 'is', 'F'],
    'AND',
    [
        [CFG.QCD_COMPLETED_FIELD, 'is', 'T'],
        'OR',
        [F.QCD('recheck'), 'is', 'T']
    ]
];
        if (flt.ir) filters.push('AND', [F.QCD('irqa') + '.' + F.IRQA('ir'), 'anyof', flt.ir]);
        if (flt.item) filters.push('AND', [F.QCD('parent') + '.' + F.QC('item'), 'anyof', flt.item]);
        if (flt.lot) filters.push('AND', [F.QCD('parent') + '.' + F.QC('lot'), 'anyof', flt.lot]);
        if (flt.verifier) filters.push('AND', [F.QCD('verifier'), 'anyof', flt.verifier]);

        const col = (name, join) => search.createColumn(join ? { name, join } : { name });
        const s = search.create({
            type: CFG.REC.QCD,
            filters,
            columns: [
                col('internalid'),
                col(F.QCD('irqa')),
                col(F.IRQA('ir'), F.QCD('irqa')),
                col(F.QC('item'), F.QCD('parent')),
                col(F.QC('lot'), F.QCD('parent')),
                col(F.QCD('verifier')),
                col(F.QCD('qty')),
                col(F.QCD('approved')),
                col(F.QCD('conditionally_approved')),
                col(F.QCD('reject')),
                col(CFG.QCD_COMPLETED_FIELD),
col(F.QCD('recheck'))

            ]
        });

        const rows = [];
        s.run().each((r) => {
            rows.push({
                id: r.id,
                irqa: r.getText(F.QCD('irqa')),
                ir: r.getText({ name: F.IRQA('ir'), join: F.QCD('irqa') }),
                item: r.getText({ name: F.QC('item'), join: F.QCD('parent') }),
                lot: r.getText({ name: F.QC('lot'), join: F.QCD('parent') }),
                verifier: r.getText(F.QCD('verifier')),
                qty: r.getValue(F.QCD('qty')),
                approved: r.getValue(F.QCD('approved')),
                conditional: r.getValue(F.QCD('conditionally_approved')),
                rejected: r.getValue(F.QCD('reject')),
                qcCompleted: r.getValue(CFG.QCD_COMPLETED_FIELD) === true ||
             r.getValue(CFG.QCD_COMPLETED_FIELD) === 'T',

recheck: r.getValue(F.QCD('recheck')) === true ||
         r.getValue(F.QCD('recheck')) === 'T'
            });
            return rows.length < 4000;
        });
        return rows;
    };

    /* ------------------------------------------------------------------
     * Load / validate
     * ------------------------------------------------------------------ */
    const loadQcd = (id) => {
        const cols = ['irqa', 'parent', 'status', 'stage', 'verifier', 'qty', 'approved',
            'conditionally_approved', 'reject', 'entered_by', 'approver', 'recheck',
            'verifier_cmt', 'approver_cmt', 'sampling', 'recheck_of', 'assigned_by'].map(F.QCD);
        const v = search.lookupFields({ type: CFG.REC.QCD, id, columns: cols });
        const val = (k) => {
            const x = v[F.QCD(k)];
            return Array.isArray(x) ? (x[0] ? x[0].value : '') : x;
        };
        const qcId = val('parent');
        const qcV = search.lookupFields({
            type: CFG.REC.QC, id: qcId,
            columns: ['item', 'lot', 'qty', 'fin_appr', 'fin_rej', 'fin_part_approved'].map(F.QC)
        });
        const qv = (k) => {
            const x = qcV[F.QC(k)];
            return Array.isArray(x) ? (x[0] ? x[0].value : '') : x;
        };
        return {
            id,
            irqa: val('irqa'), qc: qcId, status: String(val('status')), stage: String(val('stage')),
            verifier: val('verifier'), qty: num(val('qty')),
            approved: num(val('approved')), conditional: num(val('conditionally_approved')),
            rejected: num(val('reject')),
            enteredBy: val('entered_by'), approver: val('approver'),
            recheck: val('recheck') === true || val('recheck') === 'T',
            verifierComment: val('verifier_cmt'),
            assignedBy: val('assigned_by'),
            item: qv('item'), lot: qv('lot'), qcQty: num(qv('qty')),
            finAppr: num(qv('fin_appr')), finRej: num(qv('fin_rej')), finPart: num(qv('fin_part_approved'))
        };
    };

    const validate = (d, decision, comment) => {
        const user = String(runtime.getCurrentUser().id);
        // if (!isAuthorized()) throw new Error('You are not authorized to perform QA approval.');
        if (d.status !== String(CFG.QCD_STATUS.IN_GRADING) || d.stage !== String(CFG.STAGE.QA_BIN)) {
            throw new Error('QC Detail ' + d.id + ' is not pending QA approval (already processed or not eligible).');
        }
        if (d.recheck || d.approver) throw new Error('QC Detail ' + d.id + ' has already been processed.');
        if (user === String(d.verifier) || user === String(d.enteredBy) || user === String(d.assignedBy)) {
            throw new Error('Segregation of duties: the QC verifier, entry user and assigning user cannot perform QA approval.');
        }
        if (d.qty <= 0) throw new Error('Assigned quantity must be greater than zero.');
        const total = d.approved + d.conditional + d.rejected;
        if (Math.abs(total - d.qty) > 0.00001) {
            throw new Error('Approved + Conditionally Approved + Rejected (' + total + ') must equal Assigned Qty (' + d.qty + ').');
        }
        if (decision !== DECISION.APPROVE && decision !== DECISION.RECHECK) throw new Error('Invalid decision.');
        if (decision === DECISION.RECHECK && !comment) throw new Error('Remarks are required to mark a record for recheck.');
    };

    /* ------------------------------------------------------------------
     * Bin transfer
     * lines: [{qty, toBin, toStatus}]  (all from QA bin, same item/lot)
     * ------------------------------------------------------------------ */
    const createBinTransfer = (d, location, lines, memo) => {
        const bt = record.create({ type: record.Type.BIN_TRANSFER, isDynamic: true });
        bt.setValue({ fieldId: 'location', value: location });
        bt.setValue({ fieldId: 'memo', value: memo });

        lines.forEach((ln) => {
            bt.selectNewLine({ sublistId: 'inventory' });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: d.item });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'quantity', value: ln.qty });
            const inv = bt.getCurrentSublistSubrecord({ sublistId: 'inventory', fieldId: 'inventorydetail' });
            inv.selectNewLine({ sublistId: 'inventoryassignment' });
            inv.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'issueinventorynumber', value: d.lot });
            inv.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'binnumber', value: CFG.BINS.QA });
            inv.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'tobinnumber', value: ln.toBin });
            if (ln.toStatus) {
                inv.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'toinventorystatus', value: ln.toStatus });
            }
            inv.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'quantity', value: ln.qty });
            inv.commitLine({ sublistId: 'inventoryassignment' });
            bt.commitLine({ sublistId: 'inventory' });
        });
        return bt.save({ enableSourcing: true, ignoreMandatoryFields: false });
    };

    const getLocation = (irqaId) => {
        const v = search.lookupFields({ type: CFG.REC.IRQA, id: irqaId, columns: [F.IRQA('loc')] });
        const x = v[F.IRQA('loc')];
        return x && x[0] ? x[0].value : '';
    };

    /* ------------------------------------------------------------------
     * Parent updates
     * ------------------------------------------------------------------ */
    const updateQcAfterApproval = (d) => {
        const fin = d.finAppr + d.approved;
        const rej = d.finRej + d.rejected;
        const part = d.finPart + d.conditional;
        const verified = fin + rej + part;
        const values = {};
        values[F.QC('fin_appr')] = fin;
        values[F.QC('fin_rej')] = rej;
        values[F.QC('fin_part_approved')] = part;
        values[F.QC('verified')] = verified;
        values[F.QC('tobe_verified')] = Math.max(d.qcQty - verified, 0);
        values[F.QC('qa_by')] = runtime.getCurrentUser().id;
        if (d.qcQty > 0) {
            values[F.QC('approved_perc')] = (fin / d.qcQty * 100).toFixed(2);
            values[F.QC('cond_approve_perc')] = (part / d.qcQty * 100).toFixed(2);
            values[F.QC('rej_perc')] = (rej / d.qcQty * 100).toFixed(2);
        }
        if (Math.abs(verified - d.qcQty) < 0.00001) values[F.QC('status')] = CFG.QC_STATUS.COMPLETED;
        record.submitFields({ type: CFG.REC.QC, id: d.qc, values, options: { enableSourcing: false, ignoreMandatoryFields: true } });
    };

    const closeIrqaIfDone = (irqaId) => {
        let open = 0;
        search.create({
            type: CFG.REC.QC,
            filters: [
                ['isinactive', 'is', 'F'], 'AND',
                [F.QC('parent'), 'anyof', irqaId], 'AND',
                [F.QC('status'), 'noneof', CFG.QC_STATUS.COMPLETED]
            ],
            columns: ['internalid']
        }).run().each(() => { open++; return false; });
        if (open === 0) {
            const values = {};
            values[F.IRQA('status')] = CFG.IRQA_STATUS.CLOSED;
            values[F.IRQA('closed_at')] = new Date();
            record.submitFields({ type: CFG.REC.IRQA, id: irqaId, values, options: { enableSourcing: false, ignoreMandatoryFields: true } });
        }
    };

    /* ------------------------------------------------------------------
     * Lock helpers (duplicate processing prevention / safe reprocessing)
     * ------------------------------------------------------------------ */
    const setApprover = (id, approver) => {
        const v = {};
        v[F.QCD('approver')] = approver;
        record.submitFields({ type: CFG.REC.QCD, id, values: v, options: { enableSourcing: false, ignoreMandatoryFields: true } });
    };

    /* ------------------------------------------------------------------
     * Main processing
     * ------------------------------------------------------------------ */
    const processDecision = (qcdId, decision, comment, sampling) => {
        const user = runtime.getCurrentUser().id;
        requireProcessCfg(decision);
        const d = loadQcd(qcdId);
        validate(d, decision, comment);

        // lock: setting the approver moves the record out of the pending list so it cannot be processed twice
        setApprover(qcdId, user);

        try {
            const location = getLocation(d.irqa);
            if (!location) throw new Error('Inspection Location is missing on the IR-QA Core record.');

            let lines = [];
            let memo;
            if (decision === DECISION.APPROVE) {
                memo = 'QA approval - QC Detail ' + qcdId;
                if (d.approved > 0) lines.push({ qty: d.approved, toBin: CFG.BINS.APPROVED, toStatus: CFG.INV_STATUS.APPROVED });
                if (d.conditional > 0) lines.push({ qty: d.conditional, toBin: CFG.BINS.CONDITIONAL, toStatus: CFG.INV_STATUS.CONDITIONAL });
                if (d.rejected > 0) lines.push({ qty: d.rejected, toBin: CFG.BINS.REJECTED, toStatus: CFG.INV_STATUS.REJECTED });
            } else {
                memo = 'QA recheck - QC Detail ' + qcdId;
                lines.push({ qty: d.qty, toBin: CFG.BINS.RECHECK, toStatus: CFG.INV_STATUS.RECHECK });
            }

            const txId = createBinTransfer(d, location, lines, memo);

            const values = {};
            values[F.QCD('approver')] = user;
            values[F.QCD('approver_cmt')] = comment || '';
            values[F.QCD('sampling')] = !!sampling;
            if (CFG.QCD_QA_TX_FIELD) values[CFG.QCD_QA_TX_FIELD] = txId;
            if (decision === DECISION.APPROVE) {
                values[F.QCD('status')] = CFG.QCD_STATUS.COMPLETED;
                values[CFG.QCD_COMPLETED_FIELD] = true;
            } else {
                values[F.QCD('recheck')] = true;
            }
            try {
                record.submitFields({ type: CFG.REC.QCD, id: qcdId, values, options: { enableSourcing: false, ignoreMandatoryFields: true } });
                if (decision === DECISION.APPROVE) {
                    updateQcAfterApproval(d);
                    closeIrqaIfDone(d.irqa);
                }
            } catch (e) {
                // transaction exists - do NOT revert to pending, otherwise it would be moved twice
                log.error({ title: 'QA post-transaction update failed', details: 'QCD ' + qcdId + ' tx ' + txId + ': ' + e });
                throw new Error('Inventory transaction ' + txId + ' was created but record update failed. Contact the administrator; do not reprocess. ' + e.message);
            }

            log.audit({ title: 'QA ' + decision, details: 'QCD ' + qcdId + ' tx ' + txId + ' by ' + user });
            return { txId };
        } catch (e) {
            // revert lock only if no transaction was created
            if (!/Inventory transaction \d+ was created/.test(e.message)) {
                try { setApprover(qcdId, ''); } catch (e2) { log.error('Unlock failed', e2); }
            }
            log.error({ title: 'QA processing failed', details: 'QCD ' + qcdId + ': ' + e });
            throw e;
        }
    };

    return { CFG, F, DECISION, isAuthorized, getPending, loadQcd, validate, processDecision };
});