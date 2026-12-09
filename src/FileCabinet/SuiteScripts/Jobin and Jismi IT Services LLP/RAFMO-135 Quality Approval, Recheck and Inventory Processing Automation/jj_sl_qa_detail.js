/**
 * @NApiVersion 2.1
 * @NScriptType Suitelet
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
 * Description :  * Suitelet for QA approval of QC Detail records (customrecord_jj_irqa_qcd). GET: lists the QC-completed QC Details,
 *               filtered by the header filters (Vendor, PO, IR, Item, Lot No, Verifier), with a Select column and
 *               Approve / Recheck buttons. POST: processes the ticked rows (row numbers sent by the client script in a hidden
 *               field) and redirects back to the list with the result parameters (action, updated, skipped, failed, error).
 *               Approve: skips a row that is not QC completed, already has Recheck or QA Completed ticked, or has no
 *               approved / conditionally approved / rejected quantity. Otherwise it takes the item from the QC Detail (or from
 *               the Item Receipt when it has exactly one item) and picks the bins from the Inspection Location of the IR-QA
 *               Core: Diamond (28) uses QC 7 -> Bagging 10 / Rejection 9, Finding (106) uses QC 13 -> Bagging 16 / Rejection
 *               15; any other location fails the row. It ticks Recheck when the rejected quantity is above 0, checks the
 *               stock in the QC bin, creates one Bin Transfer (approved + conditionally approved to Bagging, rejected to
 *               Rejection) and sets the QC Detail's approved / conditionally approved / reject percentages of its own qty.
 *               The parent QC record is not changed on Approve. Recheck: skips a row that already has Recheck ticked,
 *               otherwise ticks Recheck on the QC Detail and, on the parent QC record, reduces Verified by the QC Detail qty,
 *               adds the qty to To Be Verified, reduces Fin Approved / Fin Part Approved / Fin Rejected by the QC Detail's
 *               approved / conditionally approved / reject, and recalculates the three QC percentages of the QC qty. No Bin
 *               Transfer is created on Recheck.
 * REVISION HISTORY :
 *
 * @version 1.0 RAFMO-135 : 7-December-2026 : Created the initial build by JJ0494
 * *********************************************************************************************************************************
 */
define(['N/ui/serverWidget', 'N/search', 'N/record', 'N/redirect', 'N/runtime', 'N/url', 'N/log'],
    (serverWidget, search, record, redirect, runtime, url, log) => {

        const QCD_TYPE = 'customrecord_jj_irqa_qcd';
        const SCRIPT_VERSION = 'v14-split-qc';

        // QC Detail fields
        const FLD_VENDOR = 'custrecord_jj_qcd_vendor';
        const FLD_PO = 'custrecord_jj_qcd_po';
        const FLD_IR = 'custrecord_jj_qcd_ir';
        const FLD_ITEM = 'custrecord_jj_qcd_item'; // TODO: confirm the Item field ID on the QC Detail record
        const FLD_LOT = 'custrecord_jj_qcd_lot_no';
        const FLD_VERIFIER = 'custrecord_jj_qcd_verifier';
        const FLD_APPROVED = 'custrecord_jj_qcd_approved';                      // decimal (quantity)
        const FLD_COND_APPROVED = 'custrecord_jj_qcd_conditionally_approved';   // decimal (quantity)
        const FLD_REJECT = 'custrecord_jj_qcd_reject';                          // decimal (quantity)
        const FLD_RECHECK = 'custrecord_jj_qcd_recheck';                        // checkbox
        const FLD_QA_COMPLETED = 'custrecord_jj_qa_completed';                  // checkbox
        const FLD_QC_COMPLETED = 'custrecord_jj_qc_completed';                  // checkbox, set by the QC stage

        // Bins (internal ids) by the Inspection Location of the IR-QA Core the QC Detail belongs to.
        // qc = bin the stock is taken from, bagging = approved + conditionally approved, rejection = rejected quantity.
        const LOC_DIAMOND = '28';
        const LOC_FINDING = '106';
        const BINS_BY_LOCATION = {};
        BINS_BY_LOCATION[LOC_DIAMOND] = { name: 'Diamond', qc: 7, bagging: 10, rejection: 9 };      // QC DIA
        BINS_BY_LOCATION[LOC_FINDING] = { name: 'Finding', qc: 13, bagging: 16, rejection: 15 };    // QC FIND
        const FLD_QCD_IRQA = 'custrecord_jj_qcd_irqa';              // QC Detail -> IR-QA Core
        const FLD_IRQA_LOC = 'custrecord_jj_irqa_loc';              // IR-QA Core Inspection Location
        const FLD_QCD_LOC = FLD_QCD_IRQA + '.' + FLD_IRQA_LOC;      // joined lookup: QC Detail -> IR-QA Core location

        // Parent QC record. It is only changed by Recheck, never by Approve.
        // Recheck of a QC Detail:
        //   Verified - QC Detail Qty (custrecord_jj_qcd_qty), To Be Verified + QC Detail Qty
        //   Fin Approved / Fin Part Approved / Fin Rejected - the QC Detail's Approved / Conditionally Approved / Reject
        //   (all applied to the value already on the QC record)
        const FLD_QCD_PARENT = 'custrecord_jj_qcd_parent';          // QC Detail -> parent QC record
        const PARENT_TYPE = 'customrecord_jj_irqa_qc';              // parent QC record type
        const FLD_P_APPROVED = 'custrecord_jj_qc_fin_appr';
        const FLD_P_COND_APPROVED = 'custrecord_jj_qc_fin_part_approved';
        const FLD_P_REJECT = 'custrecord_jj_qc_fin_rej';
        const FLD_P_VERIFIED = 'custrecord_jj_qc_verified';
        const FLD_P_TOBE_VERIFIED = 'custrecord_jj_qc_tobe_verified';
        const FLD_P_QTY = 'custrecord_jj_qc_qty';
        const FLD_QCD_QTY = 'custrecord_jj_qcd_qty';
        // Percentage fields: QC = fin approved / fin part approved / fin rejected of QC Qty,
        // QC Detail = approved / conditionally approved / reject of QC Detail Qty
        const FLD_P_APPROVED_PERC = 'custrecord_jj_qc_approved_perc';
        const FLD_P_COND_PERC = 'custrecord_jj_qc_cond_approve_perc';
        const FLD_P_REJECT_PERC = 'custrecord_jj_qc_rej_perc';
        const FLD_QCD_APPROVED_PERC = 'custrecord_jj_qcd_approve_perc';
        const FLD_QCD_COND_PERC = 'custrecord_jj_qcd_cond_perc';
        const FLD_QCD_REJECT_PERC = 'custrecord_jj_qcd_rej_perc';
        const toPerc = (part, total) => (total > 0 ? (part / total) * 100 : 0);

        // Button action -> checkbox that gets checked on every selected record
        const ACTION_FIELDS = {
            approve: FLD_QA_COMPLETED,
            recheck: FLD_RECHECK
        };

        const SUBLIST_ID = 'custpage_qcd_list';
        const CLIENT_SCRIPT = './jj_cs_qa_approval.js';

        // Header filters. key = URL parameter / row property, fieldId = Suitelet field.
        const FILTERS = [
            { key: 'vendor', fieldId: 'custpage_f_vendor', label: 'Vendor', recField: FLD_VENDOR },
            { key: 'po', fieldId: 'custpage_f_po', label: 'PO', recField: FLD_PO },
            { key: 'ir', fieldId: 'custpage_f_ir', label: 'IR', recField: FLD_IR },
            { key: 'item', fieldId: 'custpage_f_item', label: 'Item', recField: FLD_ITEM },
            { key: 'lot', fieldId: 'custpage_f_lot', label: 'Lot No', recField: FLD_LOT },
            { key: 'verifier', fieldId: 'custpage_f_verifier', label: 'Verifier', recField: FLD_VERIFIER }
        ];

        const isChecked = (value) => value === true || value === 'T';
        // Decimal field value -> number (empty / invalid = 0)
        const toQty = (value) => {
            const n = parseFloat(value);
            return isNaN(n) ? 0 : n;
        };
        const escapeHtml = (text) => String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        // setSublistValue does not accept empty values
        const safe = (text) => (text === null || text === undefined || text === '' ? ' ' : String(text));

        const onRequest = (context) => {
            try {
                log.debug('QA Approved - request', { method: context.request.method });
                if (context.request.method === 'GET') {
                    renderForm(context);
                } else {
                    processAction(context);
                }
            } catch (e) {
                log.error('QA Approved - onRequest', e);
                context.response.write('Error: ' + e.message);
            }
        };

        /* ---------------------------------- GET ---------------------------------- */

        const getAllQcdRows = () => {
            const columns = [search.createColumn({ name: 'internalid', sort: search.Sort.ASC })];
            FILTERS.forEach((f) => columns.push(search.createColumn({ name: f.recField })));
            [FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT].forEach((fieldId) =>
                columns.push(search.createColumn({ name: fieldId })));

            const qcdSearch = search.create({
                type: QCD_TYPE,
                // Only QC Details whose QC is completed are shown to QA
                filters: [['isinactive', 'is', 'F'], 'AND', [FLD_QC_COMPLETED, 'is', 'T']],
                columns: columns
            });

            const rows = [];
            const paged = qcdSearch.runPaged({ pageSize: 1000 });
            paged.pageRanges.forEach((range) => {
                paged.fetch({ index: range.index }).data.forEach((result) => {
                    const row = {
                        id: result.id,
                        approvedQty: toQty(result.getValue(FLD_APPROVED)),
                        condQty: toQty(result.getValue(FLD_COND_APPROVED)),
                        rejectQty: toQty(result.getValue(FLD_REJECT))
                    };
                    FILTERS.forEach((f) => {
                        const value = result.getValue(f.recField);
                        const text = result.getText(f.recField) || value;
                        row[f.key] = {
                            value: value === null || value === undefined ? '' : String(value),
                            text: text === null || text === undefined ? '' : String(text)
                        };
                    });
                    rows.push(row);
                });
            });
            return rows;
        };

        const applyFilters = (rows, params) => rows.filter((row) =>
            FILTERS.every((f) => !params[f.key] || row[f.key].value === params[f.key]));

        // Distinct values found in the data, so each filter only offers values that exist
        const buildOptions = (rows, key) => {
            const map = {};
            rows.forEach((row) => {
                const opt = row[key];
                if (opt.value && !map[opt.value]) map[opt.value] = opt.text || opt.value;
            });
            return Object.keys(map)
                .map((value) => ({ value: value, text: map[value] }))
                .sort((a, b) => a.text.localeCompare(b.text));
        };

        const addHiddenSublistField = (sublist, id, label) => {
            const fld = sublist.addField({ id: id, type: serverWidget.FieldType.TEXT, label: label });
            fld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
            return fld;
        };

        const addQtyField = (sublist, id, label) =>
            sublist.addField({ id: id, type: serverWidget.FieldType.FLOAT, label: label });

        const renderForm = (context) => {
            const params = context.request.parameters;

            const allRows = getAllQcdRows();
            const rows = applyFilters(allRows, params);

            const activeFilters = {};
            FILTERS.forEach((f) => { if (params[f.key]) activeFilters[f.key] = params[f.key]; });
            log.debug('QA Approved - GET', {
                totalRows: allRows.length,
                shownRows: rows.length,
                filters: activeFilters,
                resultParams: {
                    action: params.action,
                    updated: params.updated,
                    skipped: params.skipped,
                    failed: params.failed,
                    error: params.error
                }
            });

            const form = serverWidget.createForm({ title: 'QA Approved' });
            form.clientScriptModulePath = CLIENT_SCRIPT;

            // Filters
            form.addFieldGroup({ id: 'custpage_grp_filters', label: 'Filters' });

            FILTERS.forEach((f) => {
                const fld = form.addField({
                    id: f.fieldId,
                    type: serverWidget.FieldType.SELECT,
                    label: f.label,
                    container: 'custpage_grp_filters'
                });
                fld.addSelectOption({ value: '', text: '' });
                buildOptions(allRows, f.key).forEach((opt) => fld.addSelectOption({ value: opt.value, text: opt.text }));
                fld.defaultValue = params[f.key] || '';
            });

            // Select every row at once (handled in the client script)
            form.addField({
                id: 'custpage_sel_all',
                type: serverWidget.FieldType.CHECKBOX,
                label: 'Select All'
            });

            // Which button was pressed - set by the client script before submitting
            const actionFld = form.addField({
                id: 'custpage_action',
                type: serverWidget.FieldType.TEXT,
                label: 'Action'
            });
            actionFld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

            // Row numbers (0-based) ticked in the list - set by the client script before submitting.
            // A plain form field is posted reliably, unlike the list's checkbox values.
            const linesFld = form.addField({
                id: 'custpage_selected_lines',
                type: serverWidget.FieldType.TEXT,
                label: 'Selected Lines'
            });
            linesFld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

            // Sublist
            const sublist = form.addSublist({
                id: SUBLIST_ID,
                type: serverWidget.SublistType.LIST,
                label: 'QC Details (' + rows.length + ')'
            });

            sublist.addField({ id: 'custpage_qcd_select', type: serverWidget.FieldType.CHECKBOX, label: 'Select' });
            addHiddenSublistField(sublist, 'custpage_qcd_id', 'Internal ID');
            FILTERS.forEach((f) => {
                sublist.addField({ id: 'custpage_qcd_' + f.key, type: serverWidget.FieldType.TEXT, label: f.label });
            });
            addQtyField(sublist, 'custpage_qcd_approved', 'Approved');
            addQtyField(sublist, 'custpage_qcd_cond', 'Conditionally Approved');
            addQtyField(sublist, 'custpage_qcd_reject', 'Reject');

            rows.forEach((row, line) => {
                const set = (id, value) => sublist.setSublistValue({ id: id, line: line, value: value });

                set('custpage_qcd_select', 'F');
                set('custpage_qcd_id', String(row.id));
                FILTERS.forEach((f) => set('custpage_qcd_' + f.key, safe(escapeHtml(row[f.key].text))));
                set('custpage_qcd_approved', String(row.approvedQty));
                set('custpage_qcd_cond', String(row.condQty));
                set('custpage_qcd_reject', String(row.rejectQty));
            });

            form.addButton({ id: 'custpage_btn_approve', label: 'Approve', functionName: 'approveSelected' });
            form.addButton({ id: 'custpage_btn_recheck', label: 'Recheck', functionName: 'recheckSelected' });

            context.response.writePage(form);
        };

        /* ------------------------------ Approve helpers --------------------------- */

        // lookupFields returns list fields as [{value, text}] and others as plain values
        const lkValue = (obj, id) => {
            const v = obj[id];
            if (Array.isArray(v)) return v.length ? String(v[0].value) : '';
            return v === null || v === undefined ? '' : String(v);
        };
        const lkText = (obj, id) => {
            const v = obj[id];
            if (Array.isArray(v)) return v.length ? String(v[0].text) : '';
            return v === null || v === undefined ? '' : String(v);
        };

        // The transfer happens at the location the QC bin belongs to (bins are location-specific)
        const getQcBinLocation = (bins) => {
            const bin = search.lookupFields({ type: 'bin', id: bins.qc, columns: ['binnumber', 'location'] });
            const locationId = lkValue(bin, 'location');
            if (!locationId) throw new Error('Bin id ' + bins.qc + ' has no location.');
            return locationId;
        };

        // Checks that the QC bin holds enough of the item at the transfer location, and throws a
        // readable error (with where the item's stock actually is) if not.
        const checkQcBinStock = (bins, itemId, locationId, neededQty) => {
            const balances = [];
            search.create({
                type: 'inventorybalance',
                filters: [['item', 'anyof', itemId]],
                columns: ['location', 'binnumber', 'onhand']
            }).run().each((r) => {
                balances.push({
                    locationId: String(r.getValue('location') || ''),
                    location: r.getText('location') || '',
                    binId: String(r.getValue('binnumber') || ''),
                    bin: r.getText('binnumber') || '',
                    onhand: toQty(r.getValue('onhand'))
                });
                return true;
            });
            log.debug('QA Approved - bin check', {
                item: itemId, location: locationId, qcBin: bins.qc, needed: neededQty, balances: balances
            });

            const inQc = balances
                .filter((b) => b.binId === String(bins.qc) && b.locationId === String(locationId))
                .reduce((sum, b) => sum + b.onhand, 0);
            if (inQc < neededQty) {
                const where = balances.length
                    ? balances.map((b) => (b.location || b.locationId) + ' / ' + (b.bin || 'no bin') + ': ' + b.onhand).join('; ')
                    : 'no stock found';
                throw new Error('QC bin (id ' + bins.qc + ', location ' + locationId + ') has ' + inQc +
                    ' of item ' + itemId + ', needs ' + neededQty + '. Stock for this item: ' + where);
            }
        };

        // One Bin Transfer: QC bin -> Bagging bin (approved + conditionally approved) and
        // QC bin -> Rejection bin (rejected), as two lines of the same inventory detail.
        const createBinTransfer = (opts) => {
            const toQa = opts.approvedQty + opts.condQty;
            const toReject = opts.rejectQty;

            const bt = record.create({ type: record.Type.BIN_TRANSFER, isDynamic: true });
            bt.setValue({ fieldId: 'location', value: opts.locationId });
            bt.setValue({ fieldId: 'memo', value: 'QA approval - QC Detail ' + opts.qcdId });

            bt.selectNewLine({ sublistId: 'inventory' });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: opts.itemId });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'quantity', value: toQa + toReject });

            const detail = bt.getCurrentSublistSubrecord({ sublistId: 'inventory', fieldId: 'inventorydetail' });
            const addAssignment = (toBin, qty) => {
                if (qty <= 0) return;
                detail.selectNewLine({ sublistId: 'inventoryassignment' });
                detail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'binnumber', value: opts.bins.qc });
                detail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'tobinnumber', value: toBin });
                detail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: 'quantity', value: qty });
                detail.commitLine({ sublistId: 'inventoryassignment' });
            };
            addAssignment(opts.bins.bagging, toQa);
            addAssignment(opts.bins.rejection, toReject);

            bt.commitLine({ sublistId: 'inventory' });
            return bt.save();
        };

        // When the QC Detail has no item, take it from the item receipt if the receipt has exactly one item
        const findItemFromReceipt = (irId) => {
            if (!irId) return '';
            const items = {};
            search.create({
                type: search.Type.ITEM_RECEIPT,
                filters: [
                    ['internalid', 'anyof', irId], 'AND',
                    ['mainline', 'is', 'F'], 'AND',
                    ['taxline', 'is', 'F'], 'AND',
                    ['shipping', 'is', 'F'], 'AND',
                    ['cogs', 'is', 'F']
                ],
                columns: ['item']
            }).run().each((r) => {
                const id = r.getValue('item');
                if (id) items[id] = true;
                return true;
            });
            const ids = Object.keys(items);
            log.debug('QA Approved - item from receipt', { ir: irId, items: ids });
            return ids.length === 1 ? ids[0] : '';
        };

        // Recheck: verified is reduced and to be verified is increased by the QC Detail's qty, and the QC's
        // approved / conditionally approved / rejected are reduced by the QC Detail's own approved /
        // conditionally approved / reject, on top of the values already on the QC record
        const reduceQcOnRecheck = (parentId, qty, approvedQty, condQty, rejectQty) => {
            const parent = search.lookupFields({
                type: PARENT_TYPE,
                id: parentId,
                columns: [FLD_P_QTY, FLD_P_VERIFIED, FLD_P_TOBE_VERIFIED, FLD_P_APPROVED, FLD_P_COND_APPROVED, FLD_P_REJECT]
            });
            const values = {};
            values[FLD_P_VERIFIED] = toQty(parent[FLD_P_VERIFIED]) - qty;
            values[FLD_P_TOBE_VERIFIED] = toQty(parent[FLD_P_TOBE_VERIFIED]) + qty;
            values[FLD_P_APPROVED] = toQty(parent[FLD_P_APPROVED]) - approvedQty;
            values[FLD_P_COND_APPROVED] = toQty(parent[FLD_P_COND_APPROVED]) - condQty;
            values[FLD_P_REJECT] = toQty(parent[FLD_P_REJECT]) - rejectQty;
            const qcQty = toQty(parent[FLD_P_QTY]);
            values[FLD_P_APPROVED_PERC] = toPerc(values[FLD_P_APPROVED], qcQty);
            values[FLD_P_COND_PERC] = toPerc(values[FLD_P_COND_APPROVED], qcQty);
            values[FLD_P_REJECT_PERC] = toPerc(values[FLD_P_REJECT], qcQty);
            record.submitFields({
                type: PARENT_TYPE,
                id: parentId,
                values: values,
                options: { enableSourcing: false, ignoreMandatoryFields: true }
            });
            log.debug('QA Approved - QC totals reduced for recheck', { qc: parentId, values: values });
        };

        // Approve one QC Detail. Returns 'updated' or 'skipped'; throws on error.
        const approveQcd = (qcdId) => {
            const info = search.lookupFields({
                type: QCD_TYPE,
                id: qcdId,
                columns: [FLD_IR, FLD_ITEM, FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT,
                    FLD_QA_COMPLETED, FLD_QC_COMPLETED, FLD_RECHECK, FLD_QCD_PARENT, FLD_QCD_LOC, FLD_QCD_QTY]
            });

            // Only QC-completed records can be approved by QA
            if (!isChecked(info[FLD_QC_COMPLETED])) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'QC not completed');
                return 'skipped';
            }
            // Already approved (QA Completed) or already processed with a rejection (Recheck):
            // never move the stock twice
            if (isChecked(info[FLD_QA_COMPLETED]) || isChecked(info[FLD_RECHECK])) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'already QA Completed / Recheck');
                return 'skipped';
            }

            const approvedQty = toQty(info[FLD_APPROVED]);
            const condQty = toQty(info[FLD_COND_APPROVED]);
            const rejectQty = toQty(info[FLD_REJECT]);
            const totalQty = approvedQty + condQty + rejectQty;
            if (totalQty <= 0) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'no quantity entered');
                return 'skipped';
            }

            const itemId = lkValue(info, FLD_ITEM) || findItemFromReceipt(lkValue(info, FLD_IR));
            if (!itemId) {
                throw new Error('QC Detail ' + qcdId + ' has no item (field ' + FLD_ITEM +
                    ' is empty and the item receipt does not have exactly one item).');
            }

            // The Inspection Location of the IR-QA Core decides the bins: Diamond (28) or Finding (106)
            const inspectionLocation = lkValue(info, FLD_QCD_LOC);
            const bins = BINS_BY_LOCATION[inspectionLocation];
            if (!bins) {
                throw new Error('QC Detail ' + qcdId + ' has IR-QA Core location \"' + (lkText(info, FLD_QCD_LOC) || 'none') +
                    '\", expected Diamond (' + LOC_DIAMOND + ') or Finding (' + LOC_FINDING + ').');
            }

            // Bin Transfers are location-specific: use the location of the QC bin
            const locationId = getQcBinLocation(bins);

            // Flag set on Approve (QC Completed is already checked, it is what lists the record here):
            //  - Rejected qty > 0  -> Recheck
            //  - No rejected qty   -> no flag is set (QA Completed is not checked any more)
            const flagFields = rejectQty > 0 ? [FLD_RECHECK] : [];

            const setFlags = (flag) => {
                if (flagFields.length === 0) return;
                const values = {};
                flagFields.forEach((fieldId) => { values[fieldId] = flag; });
                record.submitFields({
                    type: QCD_TYPE,
                    id: qcdId,
                    values: values,
                    options: { enableSourcing: false, ignoreMandatoryFields: true }
                });
            };

            // 1. The flag is checked first
            setFlags(true);

            let btId = '';
            try {
                checkQcBinStock(bins, itemId, locationId, totalQty);

                // 2. Move the stock: QC bin -> Bagging bin / Rejection bin
                btId = createBinTransfer({
                    qcdId: qcdId, itemId: itemId, locationId: locationId, bins: bins,
                    approvedQty: approvedQty, condQty: condQty, rejectQty: rejectQty
                });
                log.audit('QA Approved - bin transfer ' + btId, {
                    qcd: qcdId, toBagging: approvedQty + condQty, toRejection: rejectQty
                });

                // 3. QC Detail percentages of its own qty (the parent QC record is not changed on Approve)
                const qcdQty = toQty(info[FLD_QCD_QTY]);
                const percValues = {};
                percValues[FLD_QCD_APPROVED_PERC] = toPerc(approvedQty, qcdQty);
                percValues[FLD_QCD_COND_PERC] = toPerc(condQty, qcdQty);
                percValues[FLD_QCD_REJECT_PERC] = toPerc(rejectQty, qcdQty);
                record.submitFields({
                    type: QCD_TYPE,
                    id: qcdId,
                    values: percValues,
                    options: { enableSourcing: false, ignoreMandatoryFields: true }
                });

            } catch (e) {
                if (btId) {
                    // Stock already moved: keep QA Completed checked so it is never moved twice
                    log.error('QA Approved - stock moved (bin transfer ' + btId + ') but a later step failed on ' + qcdId, e);
                    throw e;
                }
                // Stock was not moved: uncheck the flags again so the record can be retried
                try {
                    setFlags(false);
                } catch (e2) {
                    log.error('QA Approved - could not uncheck the flags on ' + qcdId, e2);
                }
                throw e;
            }
            return 'updated';
        };

        // Recheck one QC Detail: tick Recheck, reduce the parent QC's verified by its qty, add the qty
        // to the parent QC's to be verified and reduce the parent QC's approved / conditionally approved /
        // rejected by the QC Detail's own. Returns 'updated' or 'skipped'; throws on error.
        const recheckQcd = (qcdId) => {
            const info = search.lookupFields({
                type: QCD_TYPE,
                id: qcdId,
                columns: [FLD_RECHECK, FLD_QCD_PARENT, FLD_QCD_QTY, FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT]
            });

            // Already sent for recheck: never add its qty twice
            if (isChecked(info[FLD_RECHECK])) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'already Recheck');
                return 'skipped';
            }

            const values = {};
            values[FLD_RECHECK] = true;
            record.submitFields({
                type: QCD_TYPE,
                id: qcdId,
                values: values,
                options: { enableSourcing: false, ignoreMandatoryFields: true }
            });

            try {
                const parentId = lkValue(info, FLD_QCD_PARENT);
                if (parentId) {
                    reduceQcOnRecheck(parentId, toQty(info[FLD_QCD_QTY]), toQty(info[FLD_APPROVED]),
                        toQty(info[FLD_COND_APPROVED]), toQty(info[FLD_REJECT]));
                }
            } catch (e) {
                // Totals not updated: uncheck Recheck again so the record can be retried
                try {
                    values[FLD_RECHECK] = false;
                    record.submitFields({
                        type: QCD_TYPE,
                        id: qcdId,
                        values: values,
                        options: { enableSourcing: false, ignoreMandatoryFields: true }
                    });
                } catch (e2) {
                    log.error('QA Approved - could not uncheck Recheck on ' + qcdId, e2);
                }
                throw e;
            }
            return 'updated';
        };

        /* ---------------------------------- POST --------------------------------- */

        const processAction = (context) => {
            const req = context.request;
            const action = req.parameters.custpage_action;
            const targetField = ACTION_FIELDS[action];
            const lineCount = req.getLineCount({ group: SUBLIST_ID });

            // Row numbers ticked in the list, sent by the client script in a hidden field
            const selectedLinesParam = String(req.parameters.custpage_selected_lines || '');
            const clientSelected = {};
            selectedLinesParam.split(',').forEach((part) => {
                const n = parseInt(part, 10);
                if (!isNaN(n)) clientSelected[n] = true;
            });

            log.audit('QA Approved - POST received', {
                version: SCRIPT_VERSION,
                action: action,
                targetField: targetField || 'NONE (unknown or empty action)',
                lineCount: lineCount,
                selectedLinesParam: selectedLinesParam || '(empty)'
            });

            let selectedCount = 0;
            let updated = 0;
            let skipped = 0;
            let failed = 0;
            let firstError = '';

            for (let i = 0; i < lineCount; i++) {
                const read = (name) => req.getSublistValue({ group: SUBLIST_ID, name: name, line: i });

                const selectValue = read('custpage_qcd_select');
                const qcdId = read('custpage_qcd_id');
                // Selected = listed by the client script, or ticked in the posted list data
                const isSelected = clientSelected[i] === true || isChecked(selectValue);

                // Selected rows are always logged; the first 3 rows are logged even if unselected
                if (isSelected || i < 3) {
                    log.debug('QA Approved - row ' + i, {
                        listSelect: selectValue,
                        selectedByClient: clientSelected[i] === true,
                        id: qcdId,
                        selected: isSelected
                    });
                }

                if (!isSelected) continue;
                selectedCount++;

                if (!targetField || !qcdId) {
                    skipped++;
                    log.debug('QA Approved - row ' + i + ' skipped', {
                        reason: !targetField ? 'unknown or empty action' : 'internal id not posted',
                        action: action,
                        id: qcdId
                    });
                    continue;
                }

                try {
                    if (action === 'approve') {
                        // Bin transfer + parent QC update + QA Completed
                        if (approveQcd(qcdId) === 'updated') {
                            updated++;
                        } else {
                            skipped++;
                        }
                    } else {
                        // Recheck + add the qty to the QC's to be verified
                        if (recheckQcd(qcdId) === 'updated') {
                            updated++;
                        } else {
                            skipped++;
                        }
                    }
                    log.debug('QA Approved - processed ' + qcdId, action);
                } catch (e) {
                    failed++;
                    if (!firstError) firstError = String(e.message || e).substring(0, 200);
                    log.error('QA Approved - failed to update ' + qcdId, {
                        action: action,
                        field: targetField,
                        name: e.name,
                        message: e.message
                    });
                }
            }

            // Come back to the same filtered view
            const parameters = {
                action: action || '',
                updated: updated,
                skipped: skipped,
                failed: failed
            };
            if (firstError) parameters.error = firstError;
            FILTERS.forEach((f) => {
                if (req.parameters[f.fieldId]) parameters[f.key] = req.parameters[f.fieldId];
            });

            log.audit('QA Approved - POST done', {
                action: action,
                selected: selectedCount,
                updated: updated,
                skipped: skipped,
                failed: failed,
                firstError: firstError || 'none'
            });
            log.debug('QA Approved - redirect parameters', parameters);

            const script = runtime.getCurrentScript();
            redirect.toSuitelet({
                scriptId: script.id,
                deploymentId: script.deploymentId,
                parameters: parameters
            });
        };

        return { onRequest };
    });