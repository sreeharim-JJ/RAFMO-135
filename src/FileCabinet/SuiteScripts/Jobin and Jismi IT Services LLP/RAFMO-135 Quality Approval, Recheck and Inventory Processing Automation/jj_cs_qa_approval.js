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
 *               reloads the Suitelet with the new value whenever a header filter (Vendor, PO, IR, Item, Lot No, Verifier) changes,
 *               and ticks or unticks every row when Select All is changed. approveSelected / recheckSelected: check that at
 *               least one row is ticked, ask for confirmation, then store the action and the ticked row numbers in hidden fields
 *               and submit the form (the list's own checkbox values are not posted reliably from a custom button).
 * REVISION HISTORY :
 *
 * @version 1.0 RAFMO-135 : 7-December-2026 : Created the initial build by JJ0494
 * *********************************************************************************************************************************
 */
define(['N/currentRecord'], (currentRecord) => {

    const SUBLIST_ID = 'custpage_qcd_list';
    const COL_SELECT = 'custpage_qcd_select';

    // Suitelet field id -> URL parameter
    const FILTER_FIELDS = {
        custpage_f_vendor: 'vendor',
        custpage_f_po: 'po',
        custpage_f_ir: 'ir',
        custpage_f_item: 'item',
        custpage_f_lot: 'lot',
        custpage_f_verifier: 'verifier'
    };
    const RESULT_PARAMS = ['action', 'updated', 'skipped', 'failed', 'error'];

    const isChecked = (value) => value === true || value === 'T';

    // Row numbers (0-based) of the rows with the Select checkbox ticked
    const getSelectedLines = (rec) => {
        const lines = [];
        const count = rec.getLineCount({ sublistId: SUBLIST_ID });
        for (let i = 0; i < count; i++) {
            const value = rec.getSublistValue({ sublistId: SUBLIST_ID, fieldId: COL_SELECT, line: i });
            if (isChecked(value)) lines.push(i);
        }
        return lines;
    };

    // The list's own checkbox values are not posted when the form is submitted from a custom button,
    // so the ticked row numbers are sent in a plain hidden field instead.
    const submitAction = (rec, action, lines) => {
        rec.setValue({ fieldId: 'custpage_action', value: action });
        rec.setValue({ fieldId: 'custpage_selected_lines', value: lines.join(',') });
        if (typeof setWindowChanged === 'function') setWindowChanged(window, false);
        window.onbeforeunload = null;
        document.getElementById('main_form').submit();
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
            message = updated + ' record(s) set to QA Completed.';
        } else if (action === 'recheck') {
            message = updated + ' record(s) set to Recheck.';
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
        const rec = context.currentRecord;
        const paramName = FILTER_FIELDS[context.fieldId];

        // Any filter change reloads the list with the new value
        if (paramName) {
            const params = new URLSearchParams(window.location.search);
            const value = rec.getValue({ fieldId: context.fieldId });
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
            return;
        }

        if (context.fieldId === 'custpage_sel_all') {
            const value = rec.getValue({ fieldId: 'custpage_sel_all' });
            const count = rec.getLineCount({ sublistId: SUBLIST_ID });
            for (let i = 0; i < count; i++) {
                rec.setSublistValue({ sublistId: SUBLIST_ID, fieldId: COL_SELECT, line: i, value: value });
            }
        }
    };

    // "Approve" button: selected rows -> QA Completed checked
    const approveSelected = () => {
        const rec = currentRecord.get();
        const lines = getSelectedLines(rec);

        if (lines.length === 0) {
            alert('Please select at least one record.');
            return;
        }

        if (confirm(lines.length + ' record(s) will be set to QA Completed.\n\nDo you want to continue?')) {
            submitAction(rec, 'approve', lines);
        }
    };

    // "Recheck" button: selected rows -> Recheck checked
    const recheckSelected = () => {
        const rec = currentRecord.get();
        const lines = getSelectedLines(rec);

        if (lines.length === 0) {
            alert('Please select at least one record.');
            return;
        }

        if (confirm(lines.length + ' record(s) will be set to Recheck.\n\nDo you want to continue?')) {
            submitAction(rec, 'recheck', lines);
        }
    };

    return { pageInit, fieldChanged, approveSelected, recheckSelected };
});