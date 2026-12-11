/**
 * @NApiVersion 2.1
 * @NScriptType UserEventScript
 * @NModuleScope SameAccount
 *
 * *********************************************************************************************************************************
 *
 * Rafmoh Bullion NS IN
 *
 * RAFMO-135 : QA Suitelet – Quality Approval, Recheck and Inventory Processing Automation
 *
 * *********************************************************************************************************************************
 *
 * Author : Jobin and Jismi
 *
 * Date Created : 11-December-2026
 *
 * COPYRIGHT © 2026 Jobin & Jismi IT Services LLP.
 * All rights reserved. This script is a proprietary product of Jobin & Jismi IT Services LLP and is protected by copyright
 * law and international treaties. Unauthorized reproduction or distribution of this script, or any portion of it,
 * may result in severe civil and criminal penalties and will be prosecuted to the maximum extent possible under law.
 *
 * Description : Keeps the QC (customrecord_jj_irqa_qc) completion in step with its QC Details, whenever and however
 *               they are saved (Suitelet, UI, inline edit, other scripts), on any day or time.
 *               Deploy on BOTH QC Detail (customrecord_jj_irqa_qcd) and QC (customrecord_jj_irqa_qc).
 *               afterSubmit: finds the QC concerned and checks it:
 *                 every active QC Detail QA Completed AND To Be Verified = 0
 *                   -> QC: custrecord_jj_qc_fullycompleted ticked, custrecord_jj_qc_status = Completed (11);
 *                      IR-QA Core: custrecord_jj_irqa_status = Completed (8), custrecord_jj_irqa_date_qc_completed
 *                      stamped (kept if already set)
 *                 otherwise -> Fully Completed unticked and the IR-QA Core date cleared.
 *               Each field is a separate write; failures are logged and never block the save.
 * REVISION HISTORY :
 *
 * @version 1.0 RAFMO-135 : 11-December-2026 : Created the initial build by JJ0494
 * *********************************************************************************************************************************
 */
define(['N/search', 'N/record', 'N/log'], (search, record, log) => {

    const SCRIPT_VERSION = 'ue-v2-irqa-date';

    const QCD_TYPE = 'customrecord_jj_irqa_qcd';
    const FLD_QCD_PARENT = 'custrecord_jj_qcd_parent';
    const FLD_QA_COMPLETED = 'custrecord_jj_qa_completed';

    const QC_TYPE = 'customrecord_jj_irqa_qc';
    const FLD_P_TOBE_VERIFIED = 'custrecord_jj_qc_tobe_verified';
    const FLD_P_FULLY_COMPLETED = 'custrecord_jj_qc_fullycompleted';
    const FLD_P_STATUS = 'custrecord_jj_qc_status';
    const FLD_P_IRQA = 'custrecord_jj_qc_parent';
    const QC_STATUS_COMPLETED = '11';  // Completed
    const QC_STATUS_REOPENED = '';     // set when Fully Completed is unticked; empty = leave as is

    const IRQA_TYPE = 'customrecord_jj_irqa';
    const FLD_IRQA_STATUS = 'custrecord_jj_irqa_status';
    const IRQA_STATUS_COMPLETED = '8'; // Completed
    const FLD_IRQA_DATE_QC_COMPLETED = 'custrecord_jj_irqa_date_qc_completed'; // IR-QA Core date/time

    const isChecked = (value) => value === true || value === 'T';
    const toQty = (value) => {
        const n = parseFloat(value);
        return isNaN(n) ? 0 : n;
    };
    const lkValue = (obj, id) => {
        const v = obj[id];
        if (Array.isArray(v)) return v.length ? String(v[0].value) : '';
        return v === null || v === undefined ? '' : String(v);
    };

    const trySubmit = (type, id, values, label) => {
        try {
            record.submitFields({
                type: type,
                id: id,
                values: values,
                options: { enableSourcing: false, ignoreMandatoryFields: true }
            });
            log.audit('QC Fully Completed - ' + label, { id: id, values: values });
        } catch (e) {
            log.error('QC Fully Completed - FAILED: ' + label, { id: id, values: values, name: e.name, message: e.message });
        }
    };

    // Same rule as the QA Approved Suitelet
    const syncQc = (qcId) => {
        let total = 0;
        let pending = 0;
        search.create({
            type: QCD_TYPE,
            filters: [['isinactive', 'is', 'F'], 'AND', [FLD_QCD_PARENT, 'anyof', qcId]],
            columns: [FLD_QA_COMPLETED]
        }).run().each((r) => {
            total++;
            if (!isChecked(r.getValue(FLD_QA_COMPLETED))) pending++;
            return true;
        });

        const qc = search.lookupFields({
            type: QC_TYPE,
            id: qcId,
            columns: [FLD_P_TOBE_VERIFIED, FLD_P_FULLY_COMPLETED, FLD_P_STATUS, FLD_P_IRQA]
        });
        const tobeVerified = toQty(qc[FLD_P_TOBE_VERIFIED]);
        const wasCompleted = isChecked(qc[FLD_P_FULLY_COMPLETED]);
        const currentStatus = lkValue(qc, FLD_P_STATUS);
        const irqaId = lkValue(qc, FLD_P_IRQA);
        const shouldBeCompleted = total > 0 && pending === 0 && tobeVerified === 0;

        log.audit('QC Fully Completed - QC ' + qcId + ' check', {
            version: SCRIPT_VERSION, total: total, pending: pending, tobeVerified: tobeVerified,
            wasCompleted: wasCompleted, shouldBeCompleted: shouldBeCompleted,
            currentStatus: currentStatus, irqa: irqaId || '(none)'
        });

        if (shouldBeCompleted !== wasCompleted) {
            const v = {};
            v[FLD_P_FULLY_COMPLETED] = shouldBeCompleted;
            trySubmit(QC_TYPE, qcId, v, 'QC ' + qcId + ' Fully Completed = ' + shouldBeCompleted);
        }

        const targetStatus = shouldBeCompleted ? QC_STATUS_COMPLETED : (wasCompleted ? QC_STATUS_REOPENED : '');
        if (targetStatus && targetStatus !== currentStatus) {
            const v = {};
            v[FLD_P_STATUS] = targetStatus;
            trySubmit(QC_TYPE, qcId, v, 'QC ' + qcId + ' status = ' + targetStatus);
        }

        // IR-QA Core: status Completed (8) and the QC completed date/time; the date is cleared when reopened
        if (irqaId && (shouldBeCompleted || wasCompleted)) {
            const core = search.lookupFields({
                type: IRQA_TYPE,
                id: irqaId,
                columns: [FLD_IRQA_STATUS, FLD_IRQA_DATE_QC_COMPLETED]
            });
            const hasDate = !!core[FLD_IRQA_DATE_QC_COMPLETED];
            const v = {};
            if (shouldBeCompleted) {
                if (lkValue(core, FLD_IRQA_STATUS) !== IRQA_STATUS_COMPLETED) v[FLD_IRQA_STATUS] = IRQA_STATUS_COMPLETED;
                if (!hasDate) v[FLD_IRQA_DATE_QC_COMPLETED] = new Date();
            } else if (hasDate) {
                v[FLD_IRQA_DATE_QC_COMPLETED] = '';
            }
            if (Object.keys(v).length) {
                trySubmit(IRQA_TYPE, irqaId, v, 'IR-QA Core ' + irqaId + (shouldBeCompleted ? ' completed' : ' date cleared'));
            }
        }
    };

    // The QC(s) affected by this save
    const getQcIds = (context) => {
        const ids = {};
        const add = (id) => { if (id) ids[String(id)] = true; };
        const rec = context.newRecord || context.oldRecord;

        if (rec.type === QC_TYPE) {
            add(rec.id);
            return Object.keys(ids);
        }

        // QC Detail: its parent now, and its parent before (moved to another QC, or deleted)
        if (context.newRecord) add(context.newRecord.getValue(FLD_QCD_PARENT));
        if (context.oldRecord) add(context.oldRecord.getValue(FLD_QCD_PARENT));

        // Inline edit / submitFields only carries the changed fields: read the parent from the record
        if (!Object.keys(ids).length && context.type !== context.UserEventType.DELETE && rec.id) {
            const qcd = search.lookupFields({ type: QCD_TYPE, id: rec.id, columns: [FLD_QCD_PARENT] });
            add(lkValue(qcd, FLD_QCD_PARENT));
        }
        return Object.keys(ids);
    };

    const afterSubmit = (context) => {
        try {
            const qcIds = getQcIds(context);
            log.debug('QC Fully Completed - afterSubmit', {
                type: context.type, record: (context.newRecord || context.oldRecord).type, qcs: qcIds
            });
            qcIds.forEach((qcId) => {
                try {
                    syncQc(qcId);
                } catch (e) {
                    log.error('QC Fully Completed - could not check QC ' + qcId, e);
                }
            });
        } catch (e) {
            log.error('QC Fully Completed - afterSubmit', e);
        }
    };

    return { afterSubmit };
});