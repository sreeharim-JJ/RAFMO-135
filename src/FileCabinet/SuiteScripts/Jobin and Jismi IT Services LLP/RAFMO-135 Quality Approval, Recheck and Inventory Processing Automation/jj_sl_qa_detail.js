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
 * Description : QA approval Suitelet for QC Detail records (customrecord_jj_irqa_qcd).
 *               GET  : Lists QC Completed, not QA Completed QC Details with filters (Vendor, PO, IR, Item, Lot No,
 *                      Verifier, Sampling), paged by PAGE_SIZE rows, with Select / Select All and
 *                      Approve / Recheck / Reject buttons.
 *               POST : Processes the selected rows of the current page and returns to the same page with the results.
 *               Approve : Bin Transfer from the Class Route QA bin (custrecord_jj_qa_bin, same lot) to the Class Route
 *                         bins/statuses for the approved, conditionally approved and rejected qty; ticks QA Completed,
 *                         sets the QC Detail percentages and Status to Complete. Does not tick Recheck.
 *               Recheck : Ticks Recheck and reverses the QC Detail's quantities on the parent QC (Verified,
 *                         To Be Verified, Fin totals, percentages). No Bin Transfer.
 *               Reject  : Sampling only. One Bin Transfer to the Class Route rejection bin and rejection status:
 *                         the QC Detail qty (custrecord_jj_qcd_qty) from the QA bin (custrecord_jj_qa_bin, in the
 *                         QC Inventory Status custrecord_jj_qcinvstat) plus the QC's To Be Verified qty from the
 *                         Dest Bin (custrecord_jj_rt_dest_bin, in the status custrecord_jj_loc_inv_status).
 *                         When To Be Verified is 0 only the QA bin qty is moved. Marks the QC Detail fully rejected
 *                         and QA Completed, and closes verification on the parent QC.
 *               Approve / Reject store the Bin Transfer on custrecord_jj_qcd__qa_final_bin_transfer.
 *               Fully Completed : When all QC Details of a QC are QA Completed and To Be Verified is 0, ticks
 *                         custrecord_jj_qc_fullycompleted and sets the QC status to Completed (11); on the IR-QA Core
 *                         sets custrecord_jj_irqa_status to Completed (8) and stamps custrecord_jj_irqa_date_qc_completed.
 *                         Otherwise unticks it and clears the IR-QA Core date.
 * REVISION HISTORY :
 *
 * @version 1.0 RAFMO-135 : 7-December-2026 : Created the initial build by JJ0494
 * @version 1.2 RAFMO-135 : 11-December-2026 : Reject also sets the QC Detail Status to Complete
 * @version 1.1 RAFMO-135 : 11-December-2026 : Reject: each source bin has its own from-status (QA bin = QC Inventory
 *                          Status, Dest bin = custrecord_jj_loc_inv_status)
 * *********************************************************************************************************************************
 */
define(['N/ui/serverWidget', 'N/search', 'N/record', 'N/redirect', 'N/runtime', 'N/url', 'N/log'],
    (serverWidget, search, record, redirect, runtime, url, log) => {

        const QCD_TYPE = 'customrecord_jj_irqa_qcd';
        const SCRIPT_VERSION = 'v39-reject-status-complete';

        // Rows per page
        const PAGE_SIZE = 50;

        // QC Detail fields
        const FLD_VENDOR = 'custrecord_jj_qcd_vendor';
        const FLD_PO = 'custrecord_jj_qcd_po';
        const FLD_IR = 'custrecord_jj_qcd_ir';
        const FLD_ITEM = 'custrecord_jj_qcd_item'; // TODO: confirm the Item field ID on the QC Detail record
        const FLD_LOT = 'custrecord_jj_qcd_lot_no';
        const FLD_VERIFIER = 'custrecord_jj_qcd_verifier';
        const FLD_QCD_QTY = 'custrecord_jj_qcd_qty';
        const FLD_APPROVED = 'custrecord_jj_qcd_approved';                      // decimal (quantity)
        const FLD_COND_APPROVED = 'custrecord_jj_qcd_conditionally_approved';   // decimal (quantity)
        const FLD_REJECT = 'custrecord_jj_qcd_reject';                          // decimal (quantity)
        const FLD_RECHECK = 'custrecord_jj_qcd_recheck';                        // checkbox
        const FLD_QA_COMPLETED = 'custrecord_jj_qa_completed';                  // checkbox, set on Approve
        const FLD_QC_COMPLETED = 'custrecord_jj_qc_completed';                  // checkbox, set by the QC stage
        const FLD_SAMPLING = 'custrecord_jj_qcd_sampling';                      // checkbox, Sampling filter
        const FLD_QCD_STATUS = 'custrecord_jj_qcd_status';                      // list/record, set to Complete on Approve
        const QCD_STATUS_COMPLETE = '11'; // internal id of the Complete status (empty = found by its name, Complete / Completed)

        // Class Route (customrecord_jj_class_route): the bins and inventory statuses come from the route whose
        // Item Class equals the item class of the QC (custrecord_jj_qc_item_class) / IR-QA Core (custrecord_jj_irqa_item_class).
        const CR_TYPE = 'customrecord_jj_class_route';
        const CR_CLASS = 'custrecord_jj_rt_class';
        const CR_QC_LOCATION = 'custrecord_jj_qc_location';
        const CR_QC_BIN = 'custrecord_jj_qc_bin';
        const CR_QA_BIN = 'custrecord_jj_qa_bin';   // QA bin: stock is moved here when the QC Detail is completed; source of Approve / Reject
        const CR_DEST_BIN = 'custrecord_jj_rt_dest_bin'; // Dest bin: holds the To Be Verified qty; second source of Reject
        const CR_QC_STATUS = 'custrecord_jj_qcinvstat';  // status of the stock in the QA bin
        const CR_LOC_STATUS = 'custrecord_jj_loc_inv_status'; // status of the To Be Verified stock in the Dest bin
        const CR_APPROVED_BIN = 'custrecord_jj_approved_quantity_bin';
        const CR_APPROVED_STATUS = 'custrecord_jj_approved_status';
        const CR_COND_BIN = 'custrecord_jj_cond_approved_bin';
        const CR_COND_STATUS = 'custrecord_jj_conditional_status';
        const CR_REJECT_BIN = 'custrecord_jj_rejected_quantity_bin';
        const CR_REJECT_STATUS = 'custrecord_jj_rejection_status';

        const FLD_QCD_IRQA = 'custrecord_jj_qcd_irqa';              // QC Detail -> IR-QA Core
        const FLD_IRQA_LOC = 'custrecord_jj_irqa_loc';              // IR-QA Core Inspection Location
        const FLD_QCD_LOC = FLD_QCD_IRQA + '.' + FLD_IRQA_LOC;      // joined lookup: QC Detail -> IR-QA Core location

        // Parent QC record. Changed by Recheck / Reject, and by Approve only for the Fully Completed fields.
        const FLD_QCD_PARENT = 'custrecord_jj_qcd_parent';
        const FLD_QC_ITEM_CLASS = FLD_QCD_PARENT + '.custrecord_jj_qc_item_class';     // joined: QC Detail -> QC item class
        const FLD_IRQA_ITEM_CLASS = FLD_QCD_IRQA + '.custrecord_jj_irqa_item_class';   // joined: QC Detail -> IR-QA Core item class
        const FLD_QCD_BIN_TRANSFER = 'custrecord_jj_qcd__qa_final_bin_transfer'; // QC Detail: Bin Transfer created by Approve / Reject
        const PARENT_TYPE = 'customrecord_jj_irqa_qc';
        const FLD_P_APPROVED = 'custrecord_jj_qc_fin_appr';
        const FLD_P_COND_APPROVED = 'custrecord_jj_qc_fin_part_approved';
        const FLD_P_REJECT = 'custrecord_jj_qc_fin_rej';
        const FLD_P_VERIFIED = 'custrecord_jj_qc_verified';
        const FLD_P_TOBE_VERIFIED = 'custrecord_jj_qc_tobe_verified';
        const FLD_P_QTY = 'custrecord_jj_qc_qty';
        const FLD_P_APPROVED_PERC = 'custrecord_jj_qc_approved_perc';
        const FLD_P_COND_PERC = 'custrecord_jj_qc_cond_approve_perc';
        const FLD_P_REJECT_PERC = 'custrecord_jj_qc_rej_perc';
        const FLD_P_FULLY_COMPLETED = 'custrecord_jj_qc_fullycompleted';        // checkbox
        const FLD_P_STATUS = 'custrecord_jj_qc_status';                         // list/record, set to Completed with Fully Completed
        const QC_STATUS_COMPLETED = '11';  // Completed, set when Fully Completed is ticked
        const QC_STATUS_REOPENED = '';     // status set back when Fully Completed is unticked; empty = leave as is

        // IR-QA Core of the QC: its status is set to Completed when the QC is Fully Completed
        const FLD_P_IRQA = 'custrecord_jj_qc_parent';                           // QC -> IR-QA Core
        const IRQA_TYPE = 'customrecord_jj_irqa';
        const FLD_IRQA_STATUS = 'custrecord_jj_irqa_status';
        const IRQA_STATUS_COMPLETED = '8';  // Completed
        const FLD_IRQA_DATE_QC_COMPLETED = 'custrecord_jj_irqa_date_qc_completed'; // IR-QA Core date/time, stamped when the QC is Fully Completed

        const FLD_QCD_APPROVED_PERC = 'custrecord_jj_qcd_approve_perc';
        const FLD_QCD_COND_PERC = 'custrecord_jj_qcd_cond_perc';
        const FLD_QCD_REJECT_PERC = 'custrecord_jj_qcd_rej_perc';
        const toPerc = (part, total) => (total > 0 ? (part / total) * 100 : 0);

        // Button action -> checkbox that gets checked on every selected record
        const ACTION_FIELDS = {
            approve: FLD_QA_COMPLETED,
            recheck: FLD_RECHECK,
            reject: FLD_QA_COMPLETED
        };

        const SUBLIST_ID = 'custpage_qcd_list';
        const FLD_F_SAMPLING = 'custpage_f_sampling';
        const FLD_SEL_ALL = 'custpage_sel_all';
        const FLD_PAGE = 'custpage_page';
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
        const toQty = (value) => {
            const n = parseFloat(value);
            return isNaN(n) ? 0 : n;
        };
        const escapeHtml = (text) => String(text)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
        const escapeAttr = (text) => escapeHtml(text).replace(/"/g, '&quot;');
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

        // QC Completed and not yet QA Completed. With the Sampling filter ticked, only Sampling QC Details.
        const getAllQcdRows = (samplingOnly) => {
            const columns = [search.createColumn({ name: 'internalid', sort: search.Sort.ASC })];
            FILTERS.forEach((f) => columns.push(search.createColumn({ name: f.recField })));
            [FLD_QCD_QTY, FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT, FLD_SAMPLING].forEach((fieldId) =>
                columns.push(search.createColumn({ name: fieldId })));

            const filters = [
                ['isinactive', 'is', 'F'], 'AND',
                [FLD_QC_COMPLETED, 'is', 'T'], 'AND',
                [FLD_QA_COMPLETED, 'is', 'F']
            ];
            if (samplingOnly) filters.push('AND', [FLD_SAMPLING, 'is', 'T']);

            const qcdSearch = search.create({
                type: QCD_TYPE,
                filters: filters,
                columns: columns
            });

            const rows = [];
            const paged = qcdSearch.runPaged({ pageSize: 1000 });
            paged.pageRanges.forEach((range) => {
                paged.fetch({ index: range.index }).data.forEach((result) => {
                    const row = {
                        id: result.id,
                        qty: toQty(result.getValue(FLD_QCD_QTY)),
                        approvedQty: toQty(result.getValue(FLD_APPROVED)),
                        condQty: toQty(result.getValue(FLD_COND_APPROVED)),
                        rejectQty: toQty(result.getValue(FLD_REJECT)),
                        sampling: isChecked(result.getValue(FLD_SAMPLING))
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

        /* --------------------------------- Paging -------------------------------- */

        // Page number from the request, kept between 1 and the number of pages
        const getPageInfo = (pageParam, totalRows) => {
            const pageCount = Math.max(1, Math.ceil(totalRows / PAGE_SIZE));
            let page = parseInt(pageParam, 10);
            if (isNaN(page) || page < 1) page = 1;
            if (page > pageCount) page = pageCount;
            const start = (page - 1) * PAGE_SIZE;
            return { page: page, pageCount: pageCount, start: start, end: Math.min(start + PAGE_SIZE, totalRows) };
        };

        // The filters of the current request as URL parameters (so paging keeps them)
        const getFilterParams = (params) => {
            const out = {};
            FILTERS.forEach((f) => { if (params[f.key]) out[f.key] = params[f.key]; });
            if (isChecked(params.sampling)) out.sampling = 'T';
            return out;
        };

        const pageUrl = (filterParams, page) => {
            const script = runtime.getCurrentScript();
            return url.resolveScript({
                scriptId: script.id,
                deploymentId: script.deploymentId,
                params: Object.assign({}, filterParams, { page: String(page) })
            });
        };

        // Pager shown above the list: « Previous | Page [n] of N | Next » and the rows shown
        const buildPagerHtml = (info, totalRows, filterParams) => {
            const leave = 'window.onbeforeunload=null;';
            const linkStyle = 'color:#24385b;text-decoration:none;font-weight:bold;';
            const offStyle = 'color:#aaa;';

            const rowsText = totalRows
                ? 'Showing ' + (info.start + 1) + '–' + info.end + ' of ' + totalRows
                : 'No records';

            if (info.pageCount <= 1) {
                return '<div style="margin:10px 0;font-size:13px;">' + rowsText + '</div>';
            }

            const prev = info.page > 1
                ? '<a href="' + escapeAttr(pageUrl(filterParams, info.page - 1)) + '" onclick="' + leave + '" style="' + linkStyle + '">&laquo; Previous</a>'
                : '<span style="' + offStyle + '">&laquo; Previous</span>';
            const next = info.page < info.pageCount
                ? '<a href="' + escapeAttr(pageUrl(filterParams, info.page + 1)) + '" onclick="' + leave + '" style="' + linkStyle + '">Next &raquo;</a>'
                : '<span style="' + offStyle + '">Next &raquo;</span>';

            let options = '';
            for (let p = 1; p <= info.pageCount; p++) {
                options += '<option value="' + escapeAttr(pageUrl(filterParams, p)) + '"' +
                    (p === info.page ? ' selected' : '') + '>' + p + '</option>';
            }
            const select = '<select onchange="' + leave + 'window.location.href=this.value;" style="margin:0 4px;">' +
                options + '</select>';

            return '<div style="margin:10px 0;font-size:13px;display:flex;gap:16px;align-items:center;flex-wrap:wrap;">' +
                prev + '<span>Page' + select + 'of ' + info.pageCount + '</span>' + next +
                '<span style="color:#666;">' + rowsText + '</span></div>';
        };

        const renderForm = (context) => {
            const params = context.request.parameters;
            const samplingOnly = isChecked(params.sampling);

            const allRows = getAllQcdRows(samplingOnly);
            const rows = applyFilters(allRows, params);
            const info = getPageInfo(params.page, rows.length);
            const pageRows = rows.slice(info.start, info.end);
            const filterParams = getFilterParams(params);

            log.debug('QA Approved - GET', {
                version: SCRIPT_VERSION, sampling: samplingOnly, totalRows: allRows.length, filteredRows: rows.length,
                page: info.page, pageCount: info.pageCount, shownRows: pageRows.length
            });

            const form = serverWidget.createForm({ title: 'QA Approved' });
            form.clientScriptModulePath = CLIENT_SCRIPT;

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

            // Sampling: when ticked, only QC Details with Sampling checked are listed
            const samplingFld = form.addField({
                id: FLD_F_SAMPLING,
                type: serverWidget.FieldType.CHECKBOX,
                label: 'Sampling',
                container: 'custpage_grp_filters'
            });
            samplingFld.defaultValue = samplingOnly ? 'T' : 'F';

            // Select every row of this page at once (handled in the client script)
            form.addField({
                id: FLD_SEL_ALL,
                type: serverWidget.FieldType.CHECKBOX,
                label: 'Select All'
            });

            const actionFld = form.addField({ id: 'custpage_action', type: serverWidget.FieldType.TEXT, label: 'Action' });
            actionFld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

            const linesFld = form.addField({ id: 'custpage_selected_lines', type: serverWidget.FieldType.TEXT, label: 'Selected Lines' });
            linesFld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });

            // Current page, posted back so the list returns to the same page after an action
            const pageFld = form.addField({ id: FLD_PAGE, type: serverWidget.FieldType.TEXT, label: 'Page' });
            pageFld.updateDisplayType({ displayType: serverWidget.FieldDisplayType.HIDDEN });
            pageFld.defaultValue = String(info.page);

            // Pager
            const pagerFld = form.addField({ id: 'custpage_pager', type: serverWidget.FieldType.INLINEHTML, label: 'Pages' });
            pagerFld.updateLayoutType({ layoutType: serverWidget.FieldLayoutType.OUTSIDEBELOW });
            pagerFld.updateBreakType({ breakType: serverWidget.FieldBreakType.STARTROW });
            pagerFld.defaultValue = buildPagerHtml(info, rows.length, filterParams);

            const sublist = form.addSublist({
                id: SUBLIST_ID,
                type: serverWidget.SublistType.LIST,
                label: 'QC Details (' + rows.length + ')' +
                    (info.pageCount > 1 ? ' – Page ' + info.page + ' of ' + info.pageCount : '')
            });

            sublist.addField({ id: 'custpage_qcd_select', type: serverWidget.FieldType.CHECKBOX, label: 'Select' });
            addHiddenSublistField(sublist, 'custpage_qcd_id', 'Internal ID');
            FILTERS.forEach((f) => {
                sublist.addField({ id: 'custpage_qcd_' + f.key, type: serverWidget.FieldType.TEXT, label: f.label });
            });
            addQtyField(sublist, 'custpage_qcd_qty', 'Qty');
            addQtyField(sublist, 'custpage_qcd_approved', 'Approved');
            addQtyField(sublist, 'custpage_qcd_cond', 'Conditionally Approved');
            addQtyField(sublist, 'custpage_qcd_reject', 'Reject');
            sublist.addField({ id: 'custpage_qcd_sampling', type: serverWidget.FieldType.TEXT, label: 'Sampling' });

            pageRows.forEach((row, line) => {
                const set = (id, value) => sublist.setSublistValue({ id: id, line: line, value: value });

                set('custpage_qcd_select', 'F');
                set('custpage_qcd_id', String(row.id));
                FILTERS.forEach((f) => set('custpage_qcd_' + f.key, safe(escapeHtml(row[f.key].text))));
                set('custpage_qcd_qty', String(row.qty));
                set('custpage_qcd_approved', String(row.approvedQty));
                set('custpage_qcd_cond', String(row.condQty));
                set('custpage_qcd_reject', String(row.rejectQty));
                set('custpage_qcd_sampling', row.sampling ? 'Yes' : 'No');
            });

            form.addButton({ id: 'custpage_btn_approve', label: 'Approve', functionName: 'approveSelected' });
            form.addButton({ id: 'custpage_btn_recheck', label: 'Recheck', functionName: 'recheckSelected' });
            form.addButton({ id: 'custpage_btn_reject', label: 'Reject', functionName: 'rejectSelected' });

            context.response.writePage(form);
        };

        /* ------------------------------ Approve helpers --------------------------- */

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

        // Class Route for an item class. If several routes exist for the class, the one whose QC Location is the
        // Inspection Location of the IR-QA Core wins. Throws if there is none, or it is not unique.
        // Returns { qc, qaBin, destBin, source, qcStatus, destStatus, locationId, approved:{bin,status}, cond:{bin,status}, rejection:{bin,status} }.
        // source = the bin Approve moves the stock from: the QA bin, or the QC bin when the route has no QA bin.
        // Reject moves from the QA bin (source, status qcStatus) and the Dest bin (destBin, status destStatus).
        const routeCache = {};
        const getClassRoute = (qcdId, classId, inspectionLocation) => {
            const cacheKey = classId + '|' + inspectionLocation;
            if (classId && routeCache[cacheKey]) return routeCache[cacheKey];
            if (!classId) {
                throw new Error('QC Detail ' + qcdId + ' has no item class on its QC (custrecord_jj_qc_item_class) ' +
                    'or IR-QA Core (custrecord_jj_irqa_item_class).');
            }
            const routes = [];
            search.create({
                type: CR_TYPE,
                filters: [['isinactive', 'is', 'F'], 'AND', [CR_CLASS, 'anyof', classId]],
                columns: [CR_QC_LOCATION, CR_QC_BIN, CR_QA_BIN, CR_DEST_BIN, CR_QC_STATUS, CR_LOC_STATUS, CR_APPROVED_BIN,
                    CR_APPROVED_STATUS, CR_COND_BIN, CR_COND_STATUS, CR_REJECT_BIN, CR_REJECT_STATUS]
            }).run().each((r) => {
                const v = (name) => String(r.getValue(name) || '');
                routes.push({
                    id: r.id,
                    locationId: v(CR_QC_LOCATION),
                    qc: v(CR_QC_BIN),
                    qaBin: v(CR_QA_BIN),
                    destBin: v(CR_DEST_BIN),
                    qcStatus: v(CR_QC_STATUS),
                    destStatus: v(CR_LOC_STATUS),
                    approved: { bin: v(CR_APPROVED_BIN), status: v(CR_APPROVED_STATUS) },
                    cond: { bin: v(CR_COND_BIN), status: v(CR_COND_STATUS) },
                    rejection: { bin: v(CR_REJECT_BIN), status: v(CR_REJECT_STATUS) }
                });
                return true;
            });

            let matches = routes;
            if (matches.length > 1 && inspectionLocation) {
                const atLocation = matches.filter((m) => m.locationId === String(inspectionLocation));
                if (atLocation.length) matches = atLocation;
            }
            if (matches.length === 0) {
                throw new Error('QC Detail ' + qcdId + ': no Class Route found for item class ' + classId + '.');
            }
            if (matches.length > 1) {
                throw new Error('QC Detail ' + qcdId + ': ' + matches.length + ' Class Routes found for item class ' +
                    classId + ' (ids ' + matches.map((m) => m.id).join(', ') + ').');
            }
            const route = matches[0];

            // Source bin of Approve: the QA bin (stock is moved there when the QC Detail is completed),
            // the QC bin only when the route has no QA bin
            route.source = route.qaBin || route.qc;

            // The location of the source bin is used unless the route has a QC Location filled in
            if (route.source && !route.locationId) {
                const bin = search.lookupFields({ type: 'bin', id: route.source, columns: ['location'] });
                route.locationId = lkValue(bin, 'location');
            }
            log.debug('QA Approved - class route', { qcd: qcdId, itemClass: classId, route: route });
            routeCache[cacheKey] = route;
            return route;
        };

        // The quantities that are moved need a destination bin and status on the route (and a source bin / location)
        const assertRoute = (route, approvedQty, condQty, rejectQty) => {
            const missing = [];
            if (!route.source) missing.push('QA Bin (' + CR_QA_BIN + ') or QC Bin (' + CR_QC_BIN + ')');
            if (!route.locationId) missing.push('a location (QC Location ' + CR_QC_LOCATION + ' is blank and the QA bin has none)');
            if (approvedQty > 0) {
                if (!route.approved.bin) missing.push('Approved Quantity Bin (' + CR_APPROVED_BIN + ')');
                if (!route.approved.status) missing.push('Approved Status (' + CR_APPROVED_STATUS + ')');
            }
            if (condQty > 0) {
                if (!route.cond.bin) missing.push('Conditionally Approved Bin (' + CR_COND_BIN + ')');
                if (!route.cond.status) missing.push('Conditionally Approved Status (' + CR_COND_STATUS + ')');
            }
            if (rejectQty > 0) {
                if (!route.rejection.bin) missing.push('Rejected Quantity Bin (' + CR_REJECT_BIN + ')');
                if (!route.rejection.status) missing.push('Rejection Status (' + CR_REJECT_STATUS + ')');
            }
            if (missing.length) {
                throw new Error('Class Route ' + route.id + ' is missing: ' + missing.join(', ') + '. Fill these on the Class Route record.');
            }
        };

        // Lot (inventory number) internal id for the item. The QC Detail lot field may be a list
        // (Inventory Number) or free text, so the lot is looked up by its number for the item.
        const resolveLotId = (itemId, lotValue, lotText) => {
            const lotNumber = lotText || lotValue;
            if (!lotNumber) return '';
            let lotId = '';
            search.create({
                type: 'inventorynumber',
                filters: [['item', 'anyof', itemId], 'AND', ['inventorynumber', 'is', lotNumber]],
                columns: ['inventorynumber']
            }).run().each((r) => {
                lotId = r.id;
                return false;
            });
            // Fall back to the list value if the number search found nothing
            if (!lotId && /^\d+$/.test(lotValue) && lotValue !== lotText) lotId = lotValue;
            log.debug('QA Approved - lot', { item: itemId, lotValue: lotValue, lotText: lotText, lotId: lotId });
            return lotId;
        };

        // Checks that the given source bin holds enough of the item / lot at the transfer location and returns the
        // inventory status the stock currently has there (the "from" status of the Bin Transfer).
        // preferredStatus = the status the stock must be in for this bin when it is filled in
        // (QA bin: route QC Inventory Status; Dest bin: route Dest Inventory Status).
        // Throws a readable error (with where the stock actually is) if not.
        const getSourceBinStock = (sourceBinId, preferredStatus, itemId, lotId, locationId, neededQty) => {
            const filters = [['item', 'anyof', itemId]];
            if (lotId) filters.push('AND', ['inventorynumber', 'anyof', lotId]);

            const balances = [];
            search.create({
                type: 'inventorybalance',
                filters: filters,
                columns: ['location', 'binnumber', 'inventorynumber', 'status', 'onhand']
            }).run().each((r) => {
                balances.push({
                    locationId: String(r.getValue('location') || ''),
                    location: r.getText('location') || '',
                    binId: String(r.getValue('binnumber') || ''),
                    bin: r.getText('binnumber') || '',
                    lot: r.getText('inventorynumber') || '',
                    statusId: String(r.getValue('status') || ''),
                    status: r.getText('status') || '',
                    onhand: toQty(r.getValue('onhand'))
                });
                return true;
            });
            log.debug('QA Approved - bin check', {
                item: itemId, lot: lotId, location: locationId, sourceBin: sourceBinId, preferredStatus: preferredStatus || '(any)',
                needed: neededQty, balances: balances
            });

            // On hand in the source bin per inventory status
            const byStatus = {};
            balances
                .filter((b) => b.binId === String(sourceBinId) && b.locationId === String(locationId))
                .forEach((b) => { byStatus[b.statusId] = (byStatus[b.statusId] || 0) + b.onhand; });

            // The preferred status when it is filled in, otherwise the status the stock has in the source bin
            const statusId = preferredStatus
                ? (byStatus[preferredStatus] >= neededQty ? preferredStatus : undefined)
                : Object.keys(byStatus).find((st) => byStatus[st] >= neededQty);
            if (statusId === undefined) {
                const where = balances.length
                    ? balances.map((b) => (b.location || b.locationId) + ' / ' + (b.bin || 'no bin') + ' / ' +
                        (b.lot || 'no lot') + ' / ' + (b.status || 'no status') + ': ' + b.onhand).join('; ')
                    : 'no stock found';
                throw new Error('Source bin (id ' + sourceBinId + ', location ' + locationId + ') does not have ' + neededQty +
                    ' of item ' + itemId + (lotId ? ' lot ' + lotId : '') +
                    (preferredStatus ? ' in status ' + preferredStatus : ' in one status') + '. Stock: ' + where);
            }
            return { fromStatus: statusId };
        };

        // One Bin Transfer from the source (QA) bin, same lot, up to three inventory detail lines:
        // approved / conditionally approved / rejected -> the bin and status of each in the Class Route.
        // Field order matters in dynamic mode: the lot must be set before the bin, because the bin
        // options are filtered by the lot (otherwise: INVALID_FLD_VALUE for binnumber).
        const createBinTransfer = (opts) => {
            const total = opts.approvedQty + opts.condQty + opts.rejectQty;
            assertRoute(opts.bins, opts.approvedQty, opts.condQty, opts.rejectQty);

            const bt = record.create({ type: record.Type.BIN_TRANSFER, isDynamic: true });
            bt.setValue({ fieldId: 'location', value: opts.locationId });
            bt.setValue({ fieldId: 'memo', value: opts.memo || ('QA approval - QC Detail ' + opts.qcdId) });

            bt.selectNewLine({ sublistId: 'inventory' });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: opts.itemId });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'quantity', value: total });

            const detail = bt.getCurrentSublistSubrecord({ sublistId: 'inventory', fieldId: 'inventorydetail' });
            const setLine = (fieldId, value) =>
                detail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: fieldId, value: value });

            const addAssignment = (toBin, toStatus, qty) => {
                if (qty <= 0) return;
                detail.selectNewLine({ sublistId: 'inventoryassignment' });
                if (opts.lotId) setLine('issueinventorynumber', opts.lotId);
                setLine('binnumber', opts.bins.source);
                if (opts.fromStatus) setLine('inventorystatus', opts.fromStatus);
                setLine('tobinnumber', toBin);
                setLine('toinventorystatus', toStatus);
                setLine('quantity', qty);
                detail.commitLine({ sublistId: 'inventoryassignment' });
            };
            addAssignment(opts.bins.approved.bin, opts.bins.approved.status, opts.approvedQty);
            addAssignment(opts.bins.cond.bin, opts.bins.cond.status, opts.condQty);
            addAssignment(opts.bins.rejection.bin, opts.bins.rejection.status, opts.rejectQty);

            bt.commitLine({ sublistId: 'inventory' });
            return bt.save();
        };

        // One Bin Transfer from several source bins (each with its own qty / from-status), same lot,
        // to ONE destination bin + status (used by Reject: QA bin + Dest bin -> rejected bin).
        const createMultiSourceBinTransfer = (opts) => {
            const total = opts.sources.reduce((sum, s) => sum + s.qty, 0);

            const bt = record.create({ type: record.Type.BIN_TRANSFER, isDynamic: true });
            bt.setValue({ fieldId: 'location', value: opts.locationId });
            bt.setValue({ fieldId: 'memo', value: opts.memo });

            bt.selectNewLine({ sublistId: 'inventory' });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'item', value: opts.itemId });
            bt.setCurrentSublistValue({ sublistId: 'inventory', fieldId: 'quantity', value: total });

            const detail = bt.getCurrentSublistSubrecord({ sublistId: 'inventory', fieldId: 'inventorydetail' });
            const setLine = (fieldId, value) =>
                detail.setCurrentSublistValue({ sublistId: 'inventoryassignment', fieldId: fieldId, value: value });

            opts.sources.forEach((s) => {
                if (s.qty <= 0) return;
                detail.selectNewLine({ sublistId: 'inventoryassignment' });
                if (opts.lotId) setLine('issueinventorynumber', opts.lotId);
                setLine('binnumber', s.binId);
                if (s.fromStatus) setLine('inventorystatus', s.fromStatus);
                setLine('tobinnumber', opts.toBin);
                setLine('toinventorystatus', opts.toStatus);
                setLine('quantity', s.qty);
                detail.commitLine({ sublistId: 'inventoryassignment' });
            });

            bt.commitLine({ sublistId: 'inventory' });
            return bt.save();
        };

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

        // Item, lot, bins and transfer location of a QC Detail (info = lookupFields with item, IR, lot and location)
        const resolveStockContext = (qcdId, info) => {
            const itemId = lkValue(info, FLD_ITEM) || findItemFromReceipt(lkValue(info, FLD_IR));
            if (!itemId) {
                throw new Error('QC Detail ' + qcdId + ' has no item (field ' + FLD_ITEM +
                    ' is empty and the item receipt does not have exactly one item).');
            }

            const lotValue = lkValue(info, FLD_LOT);
            const lotId = resolveLotId(itemId, lotValue, lkText(info, FLD_LOT));
            if (lotValue && !lotId) {
                throw new Error('QC Detail ' + qcdId + ': lot "' + (lkText(info, FLD_LOT) || lotValue) +
                    '" was not found for item ' + itemId + '.');
            }

            // Bins and statuses come from the Class Route of the item class (QC first, IR-QA Core as fallback)
            const classId = lkValue(info, FLD_QC_ITEM_CLASS) || lkValue(info, FLD_IRQA_ITEM_CLASS);
            const bins = getClassRoute(qcdId, classId, lkValue(info, FLD_QCD_LOC));
            const locationId = bins.locationId;
            return { itemId: itemId, lotId: lotId, bins: bins, locationId: locationId };
        };

        // One new (unsaved) QC Detail per request, only used to read field definitions
        let blankQcd;
        const getBlankQcd = () => {
            if (!blankQcd) blankQcd = record.create({ type: QCD_TYPE });
            return blankQcd;
        };

        // Internal id of the "Complete" value of the QC Detail Status (constant, or looked up by name once per request)
        let qcdCompleteStatus;
        const getQcdCompleteStatus = () => {
            if (qcdCompleteStatus === undefined) {
                qcdCompleteStatus = QCD_STATUS_COMPLETE ? String(QCD_STATUS_COMPLETE) : '';
                if (!qcdCompleteStatus) {
                    try {
                        const field = getBlankQcd().getField({ fieldId: FLD_QCD_STATUS });
                        const options = (field && field.getSelectOptions()) || [];
                        const hit = options.filter((o) => /^complete(d)?$/i.test(String(o.text).trim()))[0];
                        qcdCompleteStatus = hit ? String(hit.value) : '';
                        if (!qcdCompleteStatus) {
                            log.error('QA Approved - QC Detail status not set', 'No "Complete" option in ' + FLD_QCD_STATUS +
                                '. Options: ' + JSON.stringify(options));
                        }
                    } catch (e) {
                        log.error('QA Approved - could not read the options of ' + FLD_QCD_STATUS, e);
                    }
                }
            }
            return qcdCompleteStatus;
        };

        // The QC Detail's QA Final Bin Transfer field keeps every transfer when it is a Multiple Select and the
        // latest one when it is a single List/Record. Its type is read once per request.
        let btFieldType;
        const getBtFieldType = () => {
            if (btFieldType === undefined) {
                try {
                    const field = getBlankQcd().getField({ fieldId: FLD_QCD_BIN_TRANSFER });
                    btFieldType = field ? field.type : '';
                } catch (e) {
                    btFieldType = '';
                    log.error('QA Approved - could not read the type of ' + FLD_QCD_BIN_TRANSFER, e);
                }
                if (!btFieldType) log.error('QA Approved', 'Field ' + FLD_QCD_BIN_TRANSFER + ' not found on the QC Detail record.');
            }
            return btFieldType;
        };

        // Writes the QC Detail result (percentages etc.) and the Bin Transfer link in ONE submitFields.
        // info = the QC Detail lookup, which must include FLD_QCD_BIN_TRANSFER. If the write with the link fails, the
        // values are saved without it: the stock has already moved, so the row must not be reported as failed for that.
        const saveQcdResult = (qcdId, values, info, btId) => {
            const submit = (vals) => record.submitFields({
                type: QCD_TYPE,
                id: qcdId,
                values: vals,
                options: { enableSourcing: false, ignoreMandatoryFields: true }
            });

            const withLink = Object.assign({}, values);
            const type = btId ? getBtFieldType() : '';
            if (type === 'multiselect') {
                const current = info[FLD_QCD_BIN_TRANSFER];
                const ids = Array.isArray(current) ? current.map((c) => String(c.value)) : [];
                if (ids.indexOf(String(btId)) === -1) ids.push(String(btId));
                withLink[FLD_QCD_BIN_TRANSFER] = ids;
            } else if (type) {
                withLink[FLD_QCD_BIN_TRANSFER] = btId;
            }

            if (withLink[FLD_QCD_BIN_TRANSFER] === undefined) {
                submit(values);
                return;
            }
            try {
                submit(withLink);
            } catch (e) {
                log.error('QA Approved - could not link bin transfer ' + btId + ' to QC Detail ' + qcdId, e);
                submit(values);
            }
        };

        // Parents of the QC Details processed in this request: Fully Completed is checked once per parent at the end
        let touchedParents = {};
        const touchParent = (parentId) => { if (parentId) touchedParents[String(parentId)] = true; };

        // Writes one set of values; a failure is only logged so the other writes still happen
        const trySubmit = (type, id, values, label) => {
            try {
                record.submitFields({
                    type: type,
                    id: id,
                    values: values,
                    options: { enableSourcing: false, ignoreMandatoryFields: true }
                });
                log.audit('QA Approved - ' + label, { id: id, values: values });
                return true;
            } catch (e) {
                log.error('QA Approved - FAILED: ' + label, { id: id, values: values, name: e.name, message: e.message });
                return false;
            }
        };

        // Keeps "Fully Completed" and the QC status in step with the QC Details, and on the IR-QA Core the status and
        // the QC completed date/time (custrecord_jj_irqa_date_qc_completed is an IR-QA Core field, not a QC field).
        // Each field is brought into line on every run, so a QC that was already ticked still gets its values.
        const updateQcFullyCompleted = (parentId) => {
            if (!parentId) return;
            try {
                let total = 0;
                let pending = 0;
                search.create({
                    type: QCD_TYPE,
                    filters: [['isinactive', 'is', 'F'], 'AND', [FLD_QCD_PARENT, 'anyof', parentId]],
                    columns: [FLD_QA_COMPLETED]
                }).run().each((r) => {
                    total++;
                    if (!isChecked(r.getValue(FLD_QA_COMPLETED))) pending++;
                    return true;
                });

                const qc = search.lookupFields({
                    type: PARENT_TYPE,
                    id: parentId,
                    columns: [FLD_P_TOBE_VERIFIED, FLD_P_FULLY_COMPLETED, FLD_P_STATUS, FLD_P_IRQA]
                });
                const tobeVerified = toQty(qc[FLD_P_TOBE_VERIFIED]);
                const wasCompleted = isChecked(qc[FLD_P_FULLY_COMPLETED]);
                const currentStatus = lkValue(qc, FLD_P_STATUS);
                const irqaId = lkValue(qc, FLD_P_IRQA);
                const shouldBeCompleted = total > 0 && pending === 0 && tobeVerified === 0;

                log.audit('QA Approved - QC ' + parentId + ' completion check', {
                    version: SCRIPT_VERSION, total: total, pending: pending, tobeVerified: tobeVerified,
                    wasCompleted: wasCompleted, shouldBeCompleted: shouldBeCompleted,
                    currentStatus: currentStatus, irqa: irqaId || '(none)'
                });

                // 1. QC Fully Completed checkbox
                if (shouldBeCompleted !== wasCompleted) {
                    const v = {};
                    v[FLD_P_FULLY_COMPLETED] = shouldBeCompleted;
                    trySubmit(PARENT_TYPE, parentId, v, 'QC ' + parentId + ' Fully Completed = ' + shouldBeCompleted);
                }

                // 2. QC status: Completed (11) when completed; the reopen status only when it was completed before
                const targetStatus = shouldBeCompleted ? QC_STATUS_COMPLETED : (wasCompleted ? QC_STATUS_REOPENED : '');
                if (targetStatus && targetStatus !== currentStatus) {
                    const v = {};
                    v[FLD_P_STATUS] = targetStatus;
                    trySubmit(PARENT_TYPE, parentId, v, 'QC ' + parentId + ' status = ' + targetStatus);
                }

                // 3. IR-QA Core: status Completed (8) and the QC completed date/time when completed (date kept if
                //    already there); the date is cleared when the QC is reopened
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
            } catch (e) {
                log.error('QA Approved - could not update Fully Completed on QC ' + parentId, e);
            }
        };

        // Approve one QC Detail. Returns 'updated' or 'skipped'; throws on error.
        const approveQcd = (qcdId) => {
            const info = search.lookupFields({
                type: QCD_TYPE,
                id: qcdId,
                columns: [FLD_IR, FLD_ITEM, FLD_LOT, FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT,
                    FLD_QA_COMPLETED, FLD_QC_COMPLETED, FLD_RECHECK, FLD_QCD_PARENT, FLD_QCD_LOC, FLD_QC_ITEM_CLASS,
                    FLD_IRQA_ITEM_CLASS, FLD_QCD_QTY, FLD_QCD_BIN_TRANSFER]
            });

            if (!isChecked(info[FLD_QC_COMPLETED])) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'QC not completed');
                return 'skipped';
            }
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

            const { itemId, lotId, bins, locationId } = resolveStockContext(qcdId, info);
            assertRoute(bins, approvedQty, condQty, rejectQty);

            // Flag set on Approve: QA Completed only (Recheck is only ticked by the Recheck button)
            const flagFields = [FLD_QA_COMPLETED];

            const setFlags = (flag) => {
                const values = {};
                flagFields.forEach((fieldId) => { values[fieldId] = flag; });
                record.submitFields({
                    type: QCD_TYPE,
                    id: qcdId,
                    values: values,
                    options: { enableSourcing: false, ignoreMandatoryFields: true }
                });
            };

            // 1. Flags first, so the same record can never be moved twice
            setFlags(true);

            let btId = '';
            try {
                const stock = getSourceBinStock(bins.source, bins.qcStatus, itemId, lotId, locationId, totalQty);

                // 2. Move the stock: QA bin -> route bins with the new statuses
                btId = createBinTransfer({
                    qcdId: qcdId, itemId: itemId, lotId: lotId, locationId: locationId, bins: bins,
                    fromStatus: stock.fromStatus,
                    approvedQty: approvedQty, condQty: condQty, rejectQty: rejectQty
                });
                log.audit('QA Approved - bin transfer ' + btId, {
                    qcd: qcdId, lot: lotId, fromBin: bins.source, approved: approvedQty, conditional: condQty, rejected: rejectQty
                });

                // 3. QC Detail percentages of its own qty
                const qcdQty = toQty(info[FLD_QCD_QTY]);
                const percValues = {};
                percValues[FLD_QCD_APPROVED_PERC] = toPerc(approvedQty, qcdQty);
                percValues[FLD_QCD_COND_PERC] = toPerc(condQty, qcdQty);
                percValues[FLD_QCD_REJECT_PERC] = toPerc(rejectQty, qcdQty);
                const completeStatus = getQcdCompleteStatus();
                if (completeStatus) percValues[FLD_QCD_STATUS] = completeStatus;

                // 4. Percentages + Bin Transfer link in one write
                saveQcdResult(qcdId, percValues, info, btId);

                // 5. Fully Completed check on the parent QC (once per QC, after all rows)
                touchParent(lkValue(info, FLD_QCD_PARENT));
            } catch (e) {
                if (btId) {
                    // Stock already moved: keep the flags so it is never moved twice
                    log.error('QA Approved - stock moved (bin transfer ' + btId + ') but a later step failed on ' + qcdId, e);
                    throw e;
                }
                // Stock was not moved: uncheck the flags so the record can be retried
                try {
                    setFlags(false);
                } catch (e2) {
                    log.error('QA Approved - could not uncheck the flags on ' + qcdId, e2);
                }
                throw e;
            }
            return 'updated';
        };

        // Reject one Sampling QC Detail. One Bin Transfer to the Class Route rejected bin + rejection status:
        //   - the QC Detail qty (custrecord_jj_qcd_qty) from the QA bin (custrecord_jj_qa_bin), in the
        //     QC Inventory Status (custrecord_jj_qcinvstat)
        //   - the QC's To Be Verified qty from the Dest bin (custrecord_jj_rt_dest_bin), in the
        //     status custrecord_jj_loc_inv_status
        // When To Be Verified is 0, only the QA bin qty is moved.
        // Returns 'updated' or 'skipped'; throws on error.
        const rejectQcd = (qcdId) => {
            const info = search.lookupFields({
                type: QCD_TYPE,
                id: qcdId,
                columns: [FLD_IR, FLD_ITEM, FLD_LOT, FLD_QCD_QTY, FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT,
                    FLD_SAMPLING, FLD_QC_COMPLETED, FLD_QA_COMPLETED, FLD_QCD_PARENT, FLD_QCD_LOC,
                    FLD_QC_ITEM_CLASS, FLD_IRQA_ITEM_CLASS, FLD_QCD_BIN_TRANSFER]
            });

            if (!isChecked(info[FLD_SAMPLING])) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'not a Sampling record');
                return 'skipped';
            }
            if (!isChecked(info[FLD_QC_COMPLETED]) || isChecked(info[FLD_QA_COMPLETED])) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'QC not completed or already QA Completed');
                return 'skipped';
            }

            const parentId = lkValue(info, FLD_QCD_PARENT);
            const parent = parentId ? search.lookupFields({
                type: PARENT_TYPE,
                id: parentId,
                columns: [FLD_P_QTY, FLD_P_VERIFIED, FLD_P_TOBE_VERIFIED, FLD_P_APPROVED, FLD_P_COND_APPROVED, FLD_P_REJECT]
            }) : {};

            const qcdQty = toQty(info[FLD_QCD_QTY]);
            const qcdApproved = toQty(info[FLD_APPROVED]);
            const qcdCond = toQty(info[FLD_COND_APPROVED]);
            const qcdReject = toQty(info[FLD_REJECT]);
            if (qcdQty <= 0) {
                log.debug('QA Approved - ' + qcdId + ' skipped', 'no QC Detail qty');
                return 'skipped';
            }

            const { itemId, lotId, bins, locationId } = resolveStockContext(qcdId, info);

            // QC Detail qty is in the QA bin, To Be Verified qty is in the Dest bin
            const tobeVerifiedQty = Math.max(toQty(parent[FLD_P_TOBE_VERIFIED]), 0);
            const rejectTotal = qcdQty + tobeVerifiedQty;

            // Each source has its own from-status: QA bin = QC Inventory Status, Dest bin = Dest Inventory Status
            const qaBin = bins.source; // QA bin (QC bin only if the route has no QA bin)
            const sources = [{ binId: qaBin, qty: qcdQty, preferredStatus: bins.qcStatus }];
            if (tobeVerifiedQty > 0) {
                if (!bins.destBin) {
                    throw new Error('Class Route ' + bins.id + ' is missing the Dest Bin (' + CR_DEST_BIN +
                        '), needed for the To Be Verified qty ' + tobeVerifiedQty + '.');
                }
                if (String(bins.destBin) === String(qaBin)) {
                    sources[0].qty += tobeVerifiedQty; // same bin: one source line (QC Inventory Status)
                } else {
                    sources.push({ binId: bins.destBin, qty: tobeVerifiedQty, preferredStatus: bins.destStatus });
                }
            }
            assertRoute(bins, 0, 0, rejectTotal);

            const setQaCompleted = (flag) => {
                const values = {};
                values[FLD_QA_COMPLETED] = flag;
                record.submitFields({
                    type: QCD_TYPE,
                    id: qcdId,
                    values: values,
                    options: { enableSourcing: false, ignoreMandatoryFields: true }
                });
            };

            // 1. Flag first, so the same record can never be moved twice
            setQaCompleted(true);

            let btId = '';
            try {
                // Each source bin must hold its own qty of this lot in its own status
                sources.forEach((s) => {
                    s.fromStatus = getSourceBinStock(s.binId, s.preferredStatus, itemId, lotId, locationId, s.qty).fromStatus;
                });

                // 2. Move: QA bin (QC Detail qty) + Dest bin (To Be Verified qty) -> Class Route rejected bin + status
                btId = createMultiSourceBinTransfer({
                    itemId: itemId, lotId: lotId, locationId: locationId,
                    sources: sources,
                    toBin: bins.rejection.bin,
                    toStatus: bins.rejection.status,
                    memo: 'Sampling reject - QC Detail ' + qcdId
                });
                log.audit('QA Approved - sampling reject bin transfer ' + btId, {
                    qcd: qcdId, qc: parentId, lot: lotId, sources: sources, qcdQty: qcdQty,
                    tobeVerified: tobeVerifiedQty, moved: rejectTotal
                });

                // 3. QC Detail: everything rejected
                const qcdValues = {};
                qcdValues[FLD_APPROVED] = 0;
                qcdValues[FLD_COND_APPROVED] = 0;
                qcdValues[FLD_REJECT] = qcdQty;
                qcdValues[FLD_QCD_APPROVED_PERC] = 0;
                qcdValues[FLD_QCD_COND_PERC] = 0;
                qcdValues[FLD_QCD_REJECT_PERC] = qcdQty > 0 ? 100 : 0;
                const completeStatus = getQcdCompleteStatus();
                if (completeStatus) qcdValues[FLD_QCD_STATUS] = completeStatus;
                saveQcdResult(qcdId, qcdValues, info, btId);

                // 4. Parent QC: sampling closes verification (To Be Verified -> 0, added to Verified),
                //    the QC Detail qty counted as rejected
                if (parentId) {
                    const pValues = {};
                    pValues[FLD_P_TOBE_VERIFIED] = 0;
                    pValues[FLD_P_VERIFIED] = toQty(parent[FLD_P_VERIFIED]) + tobeVerifiedQty;
                    pValues[FLD_P_APPROVED] = toQty(parent[FLD_P_APPROVED]) - qcdApproved;
                    pValues[FLD_P_COND_APPROVED] = toQty(parent[FLD_P_COND_APPROVED]) - qcdCond;
                    pValues[FLD_P_REJECT] = toQty(parent[FLD_P_REJECT]) - qcdReject + qcdQty;
                    const qcQty = toQty(parent[FLD_P_QTY]);
                    pValues[FLD_P_APPROVED_PERC] = toPerc(pValues[FLD_P_APPROVED], qcQty);
                    pValues[FLD_P_COND_PERC] = toPerc(pValues[FLD_P_COND_APPROVED], qcQty);
                    pValues[FLD_P_REJECT_PERC] = toPerc(pValues[FLD_P_REJECT], qcQty);
                    record.submitFields({
                        type: PARENT_TYPE,
                        id: parentId,
                        values: pValues,
                        options: { enableSourcing: false, ignoreMandatoryFields: true }
                    });
                    log.debug('QA Approved - QC updated for sampling reject', { qc: parentId, values: pValues });
                }

                // 5. Fully Completed check on the parent QC (once per QC, after all rows)
                touchParent(parentId);
            } catch (e) {
                if (btId) {
                    log.error('QA Approved - stock moved (bin transfer ' + btId + ') but a later step failed on ' + qcdId, e);
                    throw e;
                }
                try {
                    setQaCompleted(false);
                } catch (e2) {
                    log.error('QA Approved - could not uncheck QA Completed on ' + qcdId, e2);
                }
                throw e;
            }
            return 'updated';
        };

        const recheckQcd = (qcdId) => {
            const info = search.lookupFields({
                type: QCD_TYPE,
                id: qcdId,
                columns: [FLD_RECHECK, FLD_QCD_PARENT, FLD_QCD_QTY, FLD_APPROVED, FLD_COND_APPROVED, FLD_REJECT]
            });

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

            // Recheck adds the qty back to To Be Verified, so the QC can no longer be fully completed
            touchParent(lkValue(info, FLD_QCD_PARENT));
            return 'updated';
        };

        /* ---------------------------------- POST --------------------------------- */

        const processAction = (context) => {
            const req = context.request;
            const action = req.parameters.custpage_action;
            const targetField = ACTION_FIELDS[action];
            const lineCount = req.getLineCount({ group: SUBLIST_ID });

            // Select All ticked: every row of the page is processed, whatever the row checkboxes say
            const selectAll = isChecked(req.parameters[FLD_SEL_ALL]);
            const selectedLinesParam = String(req.parameters.custpage_selected_lines || '');
            const clientSelected = {};
            selectedLinesParam.split(',').forEach((part) => {
                const n = parseInt(part, 10);
                if (!isNaN(n)) clientSelected[n] = true;
            });

            log.audit('QA Approved - POST received', {
                version: SCRIPT_VERSION,
                action: action,
                lineCount: lineCount,
                page: req.parameters[FLD_PAGE] || '1',
                selectAll: selectAll,
                selectedLinesParam: selectedLinesParam || '(empty)'
            });

            touchedParents = {};
            let selectedCount = 0;
            let updated = 0;
            let skipped = 0;
            let failed = 0;
            let firstError = '';

            for (let i = 0; i < lineCount; i++) {
                const read = (name) => req.getSublistValue({ group: SUBLIST_ID, name: name, line: i });

                const qcdId = read('custpage_qcd_id');
                const isSelected = selectAll || clientSelected[i] === true || isChecked(read('custpage_qcd_select'));
                if (!isSelected) continue;
                selectedCount++;

                if (!targetField || !qcdId) {
                    skipped++;
                    log.debug('QA Approved - row ' + i + ' skipped', {
                        reason: !targetField ? 'unknown or empty action' : 'internal id not posted', id: qcdId
                    });
                    continue;
                }

                try {
                    const handler = action === 'approve' ? approveQcd : (action === 'reject' ? rejectQcd : recheckQcd);
                    const result = handler(qcdId);
                    if (result === 'updated') updated++; else skipped++;
                } catch (e) {
                    failed++;
                    if (!firstError) firstError = String(e.message || e).substring(0, 200);
                    log.error('QA Approved - failed to update ' + qcdId, {
                        action: action, field: targetField, name: e.name, message: e.message
                    });
                }
            }

            // Fully Completed: once per QC, not once per row
            Object.keys(touchedParents).forEach((parentId) => updateQcFullyCompleted(parentId));

            const parameters = { action: action || '', updated: updated, skipped: skipped, failed: failed };
            if (firstError) parameters.error = firstError;
            FILTERS.forEach((f) => {
                if (req.parameters[f.fieldId]) parameters[f.key] = req.parameters[f.fieldId];
            });
            if (isChecked(req.parameters[FLD_F_SAMPLING])) parameters.sampling = 'T';
            // Back to the same page (GET pulls it back to the last page if rows dropped off)
            if (req.parameters[FLD_PAGE]) parameters.page = req.parameters[FLD_PAGE];

            log.audit('QA Approved - POST done', {
                action: action, selected: selectedCount, updated: updated, skipped: skipped, failed: failed,
                firstError: firstError || 'none'
            });

            const script = runtime.getCurrentScript();
            redirect.toSuitelet({
                scriptId: script.id,
                deploymentId: script.deploymentId,
                parameters: parameters
            });
        };

        return { onRequest };
    });