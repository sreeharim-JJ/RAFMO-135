/**
 * @NApiVersion 2.1
 * @NScriptType ClientScript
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
 * Date Created : 7-December-2026
 *
 * COPYRIGHT © 2026 Jobin & Jismi IT Services LLP.
 * All rights reserved. This script is a proprietary product of Jobin & Jismi IT Services LLP and is protected by copyright
 * law and international treaties. Unauthorized reproduction or distribution of this script, or any portion of it,
 * may result in severe civil and criminal penalties and will be prosecuted to the maximum extent possible under law.
 *
 * Description : Client script for the QA Approved Suitelet. pageInit: reads the result parameters (action, updated, skipped, failed, error)
 *               from the URL, shows the result alert and removes the parameters so a refresh does not repeat it. fieldChanged:
 *               reloads the Suitelet whenever a header filter (Vendor, PO, IR, Item, Lot No, Verifier, Sampling) changes,
 *               ticks or unticks every row when Select All is changed, and keeps Select All in sync with the rows (ticked
 *               when every row is ticked by hand, unticked as soon as one row is unticked). approveSelected / recheckSelected:
 *               take every row when Select All is ticked, otherwise the ticked rows, check that there is at least one, ask for
 *               confirmation, then store the action and the row numbers in hidden fields and submit the form (the list's own
 *               checkbox values are not posted reliably from a custom button). rejectSelected: same, but only the rows whose
 *               Sampling column is Yes are sent; non-Sampling rows are left out with a note in the confirmation.
 * REVISION HISTORY :
 *
 * @version 1.0 RAFMO-135 : 7-December-2026 : Created the initial build by JJ0494
 * *********************************************************************************************************************************
 */
define(['N/currentRecord'], (currentRecord) => {

    const SUBLIST_ID = 'custpage_qcd_list';
    const COL_SELECT = 'custpage_qcd_select';
    const COL_SAMPLING = 'custpage_qcd_sampling';
    const FLD_SEL_ALL = 'custpage_sel_all';
    const FLD_SAMPLING = 'custpage_f_sampling';

    // Suitelet select field id -> URL parameter
    const FILTER_FIELDS = {
        custpage_f_vendor: 'vendor',
        custpage_f_po: 'po',
        custpage_f_ir: 'ir',
        custpage_f_item: 'item',
        custpage_f_lot: 'lot',
        custpage_f_verifier: 'verifier'
    };
    const RESULT_PARAMS = ['action', 'updated', 'skipped', 'failed', 'error'];

    // True while the script itself is ticking rows / Select All, so fieldChanged does not react to its own changes
    let syncing = false;

    const isChecked = (value) => value === true || value === 'T';

    const getLineCount = (rec) => rec.getLineCount({ sublistId: SUBLIST_ID });

    // Select checkbox of one row (0-based). Falls back to the legacy API, which reads the LIST sublist reliably.
    const readRowSelect = (rec, line) => {
        let value = null;
        try {
            value = rec.getSublistValue({ sublistId: SUBLIST_ID, fieldId: COL_SELECT, line: line });
        } catch (e) {
            value = null;
        }
        if ((value === null || value === undefined || value === '') && typeof nlapiGetLineItemValue === 'function') {
            value = nlapiGetLineItemValue(SUBLIST_ID, COL_SELECT, line + 1);
        }
        return isChecked(value);
    };

    // Row numbers (0-based) of the ticked rows. override = { line, value } for the row that was just clicked,
    // whose new value may not be readable with getSublistValue yet.
    const getSelectedLines = (rec, override) => {
        const lines = [];
        const count = getLineCount(rec);
        for (let i = 0; i < count; i++) {
            const ticked = override && override.line === i ? override.value : readRowSelect(rec, i);
            if (ticked) lines.push(i);
        }
        return lines;
    };

    // Every row when Select All is ticked, otherwise the ticked rows
    const getTargetLines = (rec) => {
        if (isChecked(rec.getValue({ fieldId: FLD_SEL_ALL }))) {
            const count = getLineCount(rec);
            const lines = [];
            for (let i = 0; i < count; i++) lines.push(i);
            return lines;
        }
        return getSelectedLines(rec);
    };

    // Ticks / unticks one row. currentRecord is dynamic, so the row is selected first; if the value did not
    // stick (some accounts refuse it on a LIST sublist) the legacy API sets it.
    const setRowSelect = (rec, line, value) => {
        try {
            rec.selectLine({ sublistId: SUBLIST_ID, line: line });
            rec.setCurrentSublistValue({
                sublistId: SUBLIST_ID,
                fieldId: COL_SELECT,
                value: value,
                ignoreFieldChange: true
            });
            try {
                rec.commitLine({ sublistId: SUBLIST_ID });
            } catch (e) {
                // A LIST sublist keeps the value without a commit
            }
        } catch (e) {
            // handled by the fallback below
        }
        if (readRowSelect(rec, line) !== value && typeof nlapiSetLineItemValue === 'function') {
            nlapiSetLineItemValue(SUBLIST_ID, COL_SELECT, line + 1, value ? 'T' : 'F');
        }
    };

    // Select All is ticked only when every row is ticked
    const syncSelectAll = (rec, override) => {
        const count = getLineCount(rec);
        const allTicked = count > 0 && getSelectedLines(rec, override).length === count;
        if (isChecked(rec.getValue({ fieldId: FLD_SEL_ALL })) !== allTicked) {
            rec.setValue({ fieldId: FLD_SEL_ALL, value: allTicked, ignoreFieldChange: true });
        }
    };

    // Reloads the Suitelet with one URL parameter changed (empty value removes it)
    const reloadWith = (paramName, value) => {
        const params = new URLSearchParams(window.location.search);
        if (value) {
            params.set(paramName, value);
        } else {
            params.delete(paramName);
        }
        RESULT_PARAMS.forEach((p) => params.delete(p));

        if (typeof setWindowChanged === 'function') setWindowChanged(window, false);
        window.onbeforeunload = null;
        const query = params.toString();
        window.location.href = window.location.pathname + (query ? '?' + query : '');
    };

    // The list's own checkbox values are not posted when the form is submitted from a custom button,
    // so the row numbers are sent in a plain hidden field instead.
    const submitAction = (rec, action, lines) => {
        rec.setValue({ fieldId: 'custpage_action', value: action });
        rec.setValue({ fieldId: 'custpage_selected_lines', value: lines.join(',') });
        if (typeof setWindowChanged === 'function') setWindowChanged(window, false);
        window.onbeforeunload = null;
        document.getElementById('main_form').submit();
    };

    const runAction = (action, confirmText) => {
        const rec = currentRecord.get();
        const lines = getTargetLines(rec);

        if (lines.length === 0) {
            alert('Please select at least one record.');
            return;
        }

        if (confirm(lines.length + ' record(s) ' + confirmText + '\n\nDo you want to continue?')) {
            submitAction(rec, action, lines);
        }
    };

    // Sampling column of one row ('Yes' / 'No')
    const isSamplingRow = (rec, line) => {
        let value = null;
        try {
            value = rec.getSublistValue({ sublistId: SUBLIST_ID, fieldId: COL_SAMPLING, line: line });
        } catch (e) {
            value = null;
        }
        if ((value === null || value === undefined || value === '') && typeof nlapiGetLineItemValue === 'function') {
            value = nlapiGetLineItemValue(SUBLIST_ID, COL_SAMPLING, line + 1);
        }
        return value === 'Yes';
    };

    /* ------------------------------- entry points ------------------------------- */

    const pageInit = () => {
        const params = new URLSearchParams(window.location.search);
        const action = params.get('action');
        const updated = Number(params.get('updated') || 0);
        const skipped = Number(params.get('skipped') || 0);
        const failed = Number(params.get('failed') || 0);
        const error = params.get('error');

        if (!action) return;

        let message = '';
        if (action === 'approve') {
            message = updated + ' record(s) set to QA Completed, moved to the Bagging / Rejection bins and removed from the list.';
        } else if (action === 'recheck') {
            message = updated + ' record(s) set to Recheck.';
        } else if (action === 'reject') {
            message = updated + ' Sampling record(s) rejected: QC Detail qty moved to the Rejection bin.';
        }
        if (skipped > 0) message += '\n' + skipped + ' selected record(s) were skipped.';
        if (failed > 0) {
            message += '\n' + failed + ' record(s) failed. Please check the script execution log.';
            if (error) message += '\nFirst error: ' + error;
        }

        // Remove the result params so a refresh does not repeat the alert
        RESULT_PARAMS.forEach((p) => params.delete(p));
        const query = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (query ? '?' + query : ''));

        alert(message);
    };

    const fieldChanged = (context) => {
        if (syncing) return;
        const rec = context.currentRecord;

        // A row was ticked / unticked: Select All follows the rows
        if (context.sublistId === SUBLIST_ID && context.fieldId === COL_SELECT) {
            let override = null;
            if (context.line !== undefined && context.line !== null && context.line !== '') {
                try {
                    override = {
                        line: Number(context.line),
                        value: isChecked(rec.getCurrentSublistValue({ sublistId: SUBLIST_ID, fieldId: COL_SELECT }))
                    };
                } catch (e) {
                    override = null;
                }
            }
            syncing = true;
            try {
                syncSelectAll(rec, override);
            } finally {
                syncing = false;
            }
            return;
        }

        // Select All: tick / untick every row
        if (context.fieldId === FLD_SEL_ALL) {
            const value = isChecked(rec.getValue({ fieldId: FLD_SEL_ALL }));
            syncing = true;
            try {
                const count = getLineCount(rec);
                for (let i = 0; i < count; i++) setRowSelect(rec, i, value);
            } finally {
                syncing = false;
            }
            return;
        }

        // Sampling: reload showing only the Sampling QC Details (or all again when unticked)
        if (context.fieldId === FLD_SAMPLING) {
            reloadWith('sampling', isChecked(rec.getValue({ fieldId: FLD_SAMPLING })) ? 'T' : '');
            return;
        }

        // Any other filter change reloads the list with the new value
        const paramName = FILTER_FIELDS[context.fieldId];
        if (paramName) {
            reloadWith(paramName, rec.getValue({ fieldId: context.fieldId }));
        }
    };

    // "Approve" button: rows -> QA Completed checked + Bin Transfer, then they drop off the list
    const approveSelected = () =>
        runAction('approve', 'will be set to QA Completed and moved from the QC bin.');

    // "Recheck" button: rows -> Recheck checked
    const recheckSelected = () =>
        runAction('recheck', 'will be set to Recheck.');

    // "Reject" button: Sampling rows only -> QC Detail qty to the Rejection bin
    const rejectSelected = () => {
        const rec = currentRecord.get();
        const lines = getTargetLines(rec);

        if (lines.length === 0) {
            alert('Please select at least one record.');
            return;
        }

        const samplingLines = lines.filter((line) => isSamplingRow(rec, line));
        if (samplingLines.length === 0) {
            alert('Reject is only for Sampling records. None of the selected records has Sampling checked.');
            return;
        }

        let text = samplingLines.length + ' Sampling record(s) will be rejected: the QC Detail qty will be moved ' +
            'to the Rejection bin.';
        const left = lines.length - samplingLines.length;
        if (left > 0) text += '\n' + left + ' selected record(s) without Sampling will be left as they are.';

        if (confirm(text + '\n\nDo you want to continue?')) {
            // Only the Sampling rows are sent, so untick Select All (the server would otherwise take every row)
            rec.setValue({ fieldId: FLD_SEL_ALL, value: false, ignoreFieldChange: true });
            submitAction(rec, 'reject', samplingLines);
        }
    };

    return { pageInit, fieldChanged, approveSelected, recheckSelected, rejectSelected };
});