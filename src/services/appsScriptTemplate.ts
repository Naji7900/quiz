export const DEFAULT_SPREADSHEET_ID = '1zNmNffLiaPrgWVzwLgn52pEV2HsagMVTgeQEtHlpmow';

export const DEFAULT_WEB_APP_URL =
  'https://script.google.com/macros/s/AKfycbzd1T7OoTOWHLGtAnh9Rp1lYKLmNhcxXjoG8MFmRGiSuwTzSUSUxbs7SgBUwUAeCYuf/exec';

export function buildAppsScriptCode(customSpreadsheetId?: string): string {
  const boundId =
    customSpreadsheetId &&
    customSpreadsheetId.trim().length > 15 &&
    !customSpreadsheetId.includes('/') &&
    !customSpreadsheetId.includes(' ')
      ? customSpreadsheetId.trim()
      : DEFAULT_SPREADSHEET_ID;

  return `// ============================================================================
// DO OR DIE PRO — GOOGLE APPS SCRIPT COMPLETE BACKEND ENGINE (Code.gs)
// Spreadsheet ID: ${boundId}
// ============================================================================
// DEPLOYMENT & SECURITY SETUP:
// 1. Open Google Sheet -> Extensions -> Apps Script.
// 2. Replace ALL code in Code.gs with this script and click Save.
// 3. REQUIRED — In Project Settings -> Script Properties, add:
//      Property: APPS_SCRIPT_SECRET   Value: <same secret as APPS_SCRIPT_SHARED_SECRET in server .env>
//    (Requests are rejected with SECRET_NOT_CONFIGURED until APPS_SCRIPT_SECRET is set.)
// 4. Optional (for direct Google Sheet cell edits -> auto Price Tracker & 2-way category sync):
//      Run function "installTriggers()" once from the editor toolbar.
// 5. Deploy -> Manage deployments -> Edit (or New deployment) -> Web app:
//      Execute as: Me
//      Who has access: Anyone
// ============================================================================

var TARGET_SPREADSHEET_ID = "${boundId}";

var ALL_PRODUCT_HEADERS = [
  "ID",
  "Product Name",
  "Category",
  "Price D",
  "Yuan ¥",
  "USD+",
  "Sales $",
  "Company / Supplier",
  "Shipment",
  "Origin",
  "Date Added"
];

var REGISTERED_COMPANIES_HEADERS = [
  "Company Name",
  "Phone No",
  "WhatsApp",
  "Location",
  "Category / Specialty",
  "Contact Person",
  "Status",
  "Notes",
  "Date Registered"
];

var PRICE_TRACKER_HEADERS = [
  "Date",
  "Product Name",
  "Category",
  "Movement Type",
  "Old Price D",
  "New Price D",
  "Price Delta (D)",
  "Change %",
  "Notes / Supplier"
];

var PRICE_SNAPSHOTS_HEADERS = [
  "Product ID",
  "Product Name",
  "Category",
  "Company",
  "Shipment",
  "Origin",
  "Price D",
  "Yuan ¥",
  "USD+",
  "Sales $",
  "Last Updated"
];

var PHOTOS_HEADERS = [
  "Photo Name",
  "Image URL / Link",
  "Description",
  "Brand / Category",
  "Date Added"
];

var COMPAT_HEADERS = [
  "Main Model (LCD)",
  "Compatible Models (Fits)",
  "Notes"
];

var ARCHIVED_HEADERS = [
  "ID",
  "Product Name",
  "Category",
  "Price D",
  "Yuan ¥",
  "USD+",
  "Sales $",
  "Company / Supplier",
  "Shipment",
  "Origin",
  "Date Added",
  "Archive Date"
];

var QUIZ_HISTORY_HEADERS = [
  "Session ID",
  "Timestamp",
  "Mode",
  "Categories",
  "Question Count",
  "Score",
  "Total",
  "Accuracy %",
  "Max Streak",
  "Duration Sec",
  "Summary"
];

var QUIZ_PROGRESS_HEADERS = [
  "Progress ID",
  "Timestamp",
  "Mode",
  "Categories",
  "Total Questions",
  "Current Index",
  "Score",
  "Streak",
  "Snapshots JSON",
  "State JSON"
];

var SETTINGS_HEADERS = [
  "Key",
  "Value",
  "Updated At",
  "Updated By"
];

var SYNC_LOG_HEADERS = [
  "Timestamp",
  "Source",
  "Action",
  "Status",
  "Summary",
  "Conflicts",
  "Details"
];

var SYSTEM_TABS = {
  "all product": true,
  "all products": true,
  "registered companies": true,
  "companies": true,
  "register companies": true,
  "shirkadaha": true,
  "price tracker": true,
  "tracker": true,
  "price snapshots": true,
  "price snapshot": true,
  "photos": true,
  "photo": true,
  "sawiro": true,
  "compatible lcds": true,
  "compatibility": true,
  "fits": true,
  "archived products": true,
  "quiz history": true,
  "quiz progress": true,
  "settings": true,
  "sync log": true,
  "inventory stock": true
};

// ============================================================================
// VALIDATED HEADER SCHEMAS (exact 11-column ALL PRODUCT schema preserved)
// ============================================================================

var PRODUCT_HEADER_SCHEMA = [
  { key: "id", required: true, exact: ["id", "product id", "part id", "sku", "sku / id"], contains: ["sku"] },
  { key: "name", required: true, exact: ["product name", "name", "product", "item name", "model"], excludes: ["id", "product id", "part id", "company"] },
  { key: "cat", required: true, exact: ["category", "category (brand _part type)", "cat", "part type"], contains: ["category"] },
  { key: "d", required: true, exact: ["price d", "price (d)", "dirham", "aed", "d"], contains: ["price d", "dirham"] },
  { key: "yuan", required: true, exact: ["yuan ¥", "yuan", "rmb", "cny", "¥"], contains: ["yuan", "¥", "rmb"] },
  { key: "usd", required: true, exact: ["usd+", "usd +", "usd", "cost usd"], excludes: ["sales", "sale"] },
  { key: "salesPrice", required: true, exact: ["sales $", "sales", "sale $", "sale price", "selling price", "retail"], contains: ["sales"] },
  { key: "company", required: true, exact: ["company / supplier", "company", "supplier", "company name", "vendor"], contains: ["company", "supplier"] },
  { key: "shippingMethod", required: true, exact: ["shipment", "cargo / shipping", "cargo", "shipping", "shipping method"], contains: ["ship", "cargo"] },
  { key: "origin", required: true, exact: ["origin", "country of origin", "country", "from"], contains: ["origin"] },
  { key: "date", required: true, exact: ["date added", "date", "purchase date", "added date", "created"], contains: ["date added", "purchase date"] }
];

var ARCHIVED_HEADER_SCHEMA = PRODUCT_HEADER_SCHEMA.concat([
  { key: "archivedAt", required: true, exact: ["archive date", "archived at", "archived date", "deleted at"], contains: ["archive"] }
]);

var COMPANY_HEADER_SCHEMA = [
  { key: "name", required: true, exact: ["company name", "name", "company"] },
  { key: "phoneNo", required: true, exact: ["phone no", "phone", "phone number"] },
  { key: "whatsappNo", required: true, exact: ["whatsapp", "whatsapp no"] },
  { key: "location", required: true, exact: ["location", "address", "city"] },
  { key: "category", required: true, exact: ["category / specialty", "category", "specialty"] },
  { key: "contactPerson", required: true, exact: ["contact person", "contact"] },
  { key: "status", required: true, exact: ["status"] },
  { key: "note", required: true, exact: ["notes", "note"] },
  { key: "createdAt", required: true, exact: ["date registered", "created at", "date"] }
];

var PRICE_TRACKER_HEADER_SCHEMA = [
  { key: "date", required: true, exact: ["date", "timestamp"] },
  { key: "name", required: true, exact: ["product name", "name", "product"] },
  { key: "cat", required: true, exact: ["category", "cat"] },
  { key: "movementType", required: true, exact: ["movement type", "type", "change type"] },
  { key: "oldPrice", required: true, exact: ["old price d", "old price", "previous price"] },
  { key: "newPrice", required: true, exact: ["new price d", "new price", "current price"] },
  { key: "delta", required: true, exact: ["price delta (d)", "delta", "price difference", "difference"] },
  { key: "percentage", required: true, exact: ["change %", "percentage", "%"] },
  { key: "note", required: true, exact: ["notes / supplier", "notes", "note", "supplier"] }
];

var PRICE_SNAPSHOTS_HEADER_SCHEMA = [
  { key: "id", required: true, exact: ["product id", "id"] },
  { key: "name", required: true, exact: ["product name", "name"] },
  { key: "cat", required: true, exact: ["category", "cat"] },
  { key: "company", required: true, exact: ["company", "company / supplier", "supplier"] },
  { key: "shippingMethod", required: true, exact: ["shipment", "cargo / shipping", "shipping"] },
  { key: "origin", required: true, exact: ["origin", "country"] },
  { key: "d", required: true, exact: ["price d", "d", "dirham"] },
  { key: "yuan", required: true, exact: ["yuan ¥", "yuan"] },
  { key: "usd", required: true, exact: ["usd+", "usd"] },
  { key: "salesPrice", required: true, exact: ["sales $", "sales"] },
  { key: "lastUpdated", required: true, exact: ["last updated", "updated at", "date"] }
];

var PHOTOS_HEADER_SCHEMA = [
  { key: "name", required: true, exact: ["photo name", "name"] },
  { key: "url", required: true, exact: ["image url / link", "url", "image url", "link"] },
  { key: "description", required: true, exact: ["description", "desc"] },
  { key: "brand", required: true, exact: ["brand / category", "brand", "category"] },
  { key: "createdAt", required: true, exact: ["date added", "created at", "date"] }
];

var COMPAT_HEADER_SCHEMA = [
  { key: "lcd", required: true, exact: ["main model (lcd)", "main model", "lcd"] },
  { key: "fits", required: true, exact: ["compatible models (fits)", "compatible models", "fits"] },
  { key: "note", required: true, exact: ["notes", "note"] }
];

var SETTINGS_HEADER_SCHEMA = [
  { key: "key", required: true, exact: ["key", "setting"] },
  { key: "value", required: true, exact: ["value"] },
  { key: "updatedAt", required: true, exact: ["updated at", "timestamp"] },
  { key: "updatedBy", required: true, exact: ["updated by", "source"] }
];

var SYNC_LOG_HEADER_SCHEMA = [
  { key: "timestamp", required: true, exact: ["timestamp", "date"] },
  { key: "source", required: true, exact: ["source"] },
  { key: "action", required: true, exact: ["action"] },
  { key: "status", required: true, exact: ["status"] },
  { key: "summary", required: true, exact: ["summary", "message"] },
  { key: "conflicts", required: true, exact: ["conflicts", "conflicts count"] },
  { key: "details", required: true, exact: ["details", "detail"] }
];

var QUIZ_HISTORY_HEADER_SCHEMA = [
  { key: "id", required: true, exact: ["session id", "id"] },
  { key: "timestamp", required: true, exact: ["timestamp", "date"] },
  { key: "mode", required: true, exact: ["mode"] },
  { key: "categories", required: true, exact: ["categories"] },
  { key: "questionCount", required: true, exact: ["question count"] },
  { key: "score", required: true, exact: ["score"] },
  { key: "total", required: true, exact: ["total"] },
  { key: "accuracy", required: true, exact: ["accuracy %", "accuracy"] },
  { key: "maxStreak", required: true, exact: ["max streak"] },
  { key: "durationSec", required: true, exact: ["duration sec"] },
  { key: "summary", required: true, exact: ["summary"] }
];

var QUIZ_PROGRESS_HEADER_SCHEMA = [
  { key: "id", required: true, exact: ["progress id", "id"] },
  { key: "timestamp", required: true, exact: ["timestamp", "date"] },
  { key: "mode", required: true, exact: ["mode"] },
  { key: "categories", required: true, exact: ["categories"] },
  { key: "totalQuestions", required: true, exact: ["total questions"] },
  { key: "currentIndex", required: true, exact: ["current index"] },
  { key: "score", required: true, exact: ["score"] },
  { key: "streak", required: true, exact: ["streak"] },
  { key: "snapshotsJson", required: true, exact: ["snapshots json"] },
  { key: "stateJson", required: true, exact: ["state json"] }
];

function _makeError(code, message) {
  var err = new Error(message);
  err.errorCode = code;
  return err;
}

function setupSecurity(secretToken) {
  if (!secretToken || String(secretToken).trim().length < 8) {
    throw _makeError("VALIDATION_ERROR", "Provide a secret token at least 8 characters long.");
  }
  PropertiesService.getScriptProperties().setProperty("APPS_SCRIPT_SECRET", String(secretToken).trim());
  return "APPS_SCRIPT_SECRET saved cleanly.";
}

function installTriggers() {
  var ss = _getSpreadsheet();
  var triggers = ScriptApp.getProjectTriggers();
  for (var i = 0; i < triggers.length; i++) {
    if (triggers[i].getHandlerFunction() === "onSheetEditTrigger") {
      ScriptApp.deleteTrigger(triggers[i]);
    }
  }
  ScriptApp.newTrigger("onSheetEditTrigger").forSpreadsheet(ss).onEdit().create();
  return "Installed onSheetEditTrigger.";
}

function _getSpreadsheet() {
  if (TARGET_SPREADSHEET_ID && TARGET_SPREADSHEET_ID.length > 15 && TARGET_SPREADSHEET_ID.indexOf("http") === -1) {
    try {
      var opened = SpreadsheetApp.openById(TARGET_SPREADSHEET_ID);
      if (!opened) {
        throw _makeError("SPREADSHEET_ACCESS_ERROR", "Target spreadsheet not found for ID: " + TARGET_SPREADSHEET_ID);
      }
      return opened;
    } catch (e) {
      throw _makeError(
        "SPREADSHEET_ACCESS_ERROR",
        "Unable to open target spreadsheet ID " + TARGET_SPREADSHEET_ID + ": " + (e && e.message ? e.message : String(e))
      );
    }
  }
  var active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) {
    throw _makeError("SPREADSHEET_ACCESS_ERROR", "Unable to resolve active spreadsheet.");
  }
  return active;
}

function _jsonResponse(success, message, data, errorCode) {
  var body = {
    success: Boolean(success),
    message: String(message || ""),
    timestamp: new Date().toISOString()
  };
  if (data !== undefined && data !== null) {
    body.data = data;
    if (typeof data === "object" && !Array.isArray(data)) {
      for (var k in data) {
        if (Object.prototype.hasOwnProperty.call(data, k) && body[k] === undefined) {
          body[k] = data[k];
        }
      }
    }
  }
  if (errorCode) body.errorCode = String(errorCode);
  return ContentService.createTextOutput(JSON.stringify(body)).setMimeType(ContentService.MimeType.JSON);
}

function _safeCompare(a, b) {
  var sA = String(a || "");
  var sB = String(b || "");
  if (sA.length !== sB.length) return false;
  var diff = 0;
  for (var i = 0; i < sA.length; i++) {
    diff |= sA.charCodeAt(i) ^ sB.charCodeAt(i);
  }
  return diff === 0;
}

function _verifyAuth(payload, e) {
  var configured = "";
  try {
    configured = String(PropertiesService.getScriptProperties().getProperty("APPS_SCRIPT_SECRET") || "").trim();
  } catch (err) {
    return {
      ok: false,
      authConfigured: false,
      errorCode: "AUTH_STORAGE_ERROR",
      message: "Failed to read APPS_SCRIPT_SECRET from Script Properties: " + (err && err.message ? err.message : String(err))
    };
  }
  if (!configured) {
    return {
      ok: false,
      authConfigured: false,
      errorCode: "SECRET_NOT_CONFIGURED",
      message: "API rejected: APPS_SCRIPT_SECRET is not configured in Apps Script Script Properties."
    };
  }
  var provided = "";
  if (payload && (payload.apiSecret || payload.secret || payload.token)) {
    provided = String(payload.apiSecret || payload.secret || payload.token).trim();
  } else if (e && e.parameter && (e.parameter.apiSecret || e.parameter.secret || e.parameter.token)) {
    provided = String(e.parameter.apiSecret || e.parameter.secret || e.parameter.token).trim();
  }
  if (!provided || !_safeCompare(provided, configured)) {
    return {
      ok: false,
      authConfigured: true,
      errorCode: "UNAUTHORIZED",
      message: "Unauthorized API secret token."
    };
  }
  return { ok: true, authConfigured: true };
}

function _sanitizeCell(val, allowLeadingPlusForPhone) {
  if (val === null || val === undefined) return "";
  if (typeof val === "number") return isNaN(val) ? 0 : val;
  var s = String(val).trim();
  if (!s) return "";
  if (/^[=+\\-@\\t\\r]/.test(s)) {
    if (allowLeadingPlusForPhone && /^\\+[0-9\\s()-]+$/.test(s)) {
      return "'" + s;
    }
    return "'" + s;
  }
  return s;
}

function _toNumber(val, fallback) {
  if (typeof val === "number") return isNaN(val) ? (fallback !== undefined ? fallback : 0) : val;
  var cleaned = String(val === undefined || val === null ? "" : val).replace(/[^0-9.-]/g, "");
  var num = parseFloat(cleaned);
  return isNaN(num) ? (fallback !== undefined ? fallback : 0) : num;
}

function _normKey(str) {
  return String(str || "").trim().replace(/\\s+/g, " ").toLowerCase();
}

// ============================================================================
// ORIGIN & SHIPMENT PRESERVATION (never coerce unknown/empty to China/Dubai/By Air)
// ============================================================================

function _normShip(str) {
  var s = String(str === undefined || str === null ? "" : str).trim().replace(/\\s+/g, " ").toLowerCase();
  if (!s) return "";
  if (s === "sea" || s === "by sea" || s.indexOf("by sea") !== -1) return "by sea";
  if (s === "air" || s === "by air" || s.indexOf("by air") !== -1) return "by air";
  return s;
}

function _formatShipLabel(str) {
  if (str === undefined || str === null) return "";
  var trimmed = String(str).trim();
  if (!trimmed) return "";
  var lower = trimmed.toLowerCase();
  if (lower === "sea" || lower === "by sea") return "By Sea";
  if (lower === "air" || lower === "by air") return "By Air";
  return trimmed;
}

function _toAppShippingMethod(str) {
  if (str === undefined || str === null) return "";
  var trimmed = String(str).trim();
  if (!trimmed) return "";
  var lower = trimmed.toLowerCase();
  if (lower === "sea" || lower === "by sea") return "sea";
  if (lower === "air" || lower === "by air") return "air";
  return trimmed;
}

function _formatOriginLabel(str) {
  if (str === undefined || str === null) return "";
  var trimmed = String(str).trim();
  if (!trimmed) return "";
  var lower = trimmed.toLowerCase();
  if (lower === "china" || lower === "chn") return "China";
  if (lower === "dubai" || lower === "dubia" || lower === "dxb") return "Dubai";
  return trimmed;
}

function _isoDate(val) {
  if (val instanceof Date && !isNaN(val.getTime())) {
    return Utilities.formatDate(val, Session.getScriptTimeZone() || "UTC", "yyyy-MM-dd");
  }
  var s = String(val === undefined || val === null ? "" : val).trim();
  if (/^\\d{4}-\\d{2}-\\d{2}/.test(s)) return s.slice(0, 10);
  if (s) return s;
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "UTC", "yyyy-MM-dd");
}

function _ensureSheet(ss, names, defaultHeaders, headerBg, headerFg) {
  var sh = null;
  for (var i = 0; i < names.length; i++) {
    sh = ss.getSheetByName(names[i]);
    if (sh) break;
  }
  if (!sh) {
    sh = ss.insertSheet(names[0]);
    sh.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    sh.getRange(1, 1, 1, defaultHeaders.length)
      .setFontWeight("bold")
      .setBackground(headerBg || "#0b1324")
      .setFontColor(headerFg || "#38bdf8");
    sh.setFrozenRows(1);
  } else if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    sh.getRange(1, 1, 1, defaultHeaders.length)
      .setFontWeight("bold")
      .setBackground(headerBg || "#0b1324")
      .setFontColor(headerFg || "#38bdf8");
    sh.setFrozenRows(1);
  }
  return sh;
}

function _matchHeaderIndex(headers, fieldSpec, usedIndices) {
  var h;
  // Pass 1: exact alias match
  for (h = 0; h < headers.length; h++) {
    if (usedIndices[h]) continue;
    var head = headers[h];
    if (!head) continue;
    if (fieldSpec.exact) {
      for (var ei = 0; ei < fieldSpec.exact.length; ei++) {
        if (head === fieldSpec.exact[ei]) return h;
      }
    }
  }
  // Pass 2: controlled contains match respecting excludes
  if (fieldSpec.contains) {
    for (h = 0; h < headers.length; h++) {
      if (usedIndices[h]) continue;
      var head2 = headers[h];
      if (!head2) continue;
      var excluded = false;
      if (fieldSpec.excludes) {
        for (var ex = 0; ex < fieldSpec.excludes.length; ex++) {
          if (head2.indexOf(fieldSpec.excludes[ex]) !== -1) {
            excluded = true;
            break;
          }
        }
      }
      if (excluded) continue;
      for (var ci = 0; ci < fieldSpec.contains.length; ci++) {
        if (head2.indexOf(fieldSpec.contains[ci]) !== -1) return h;
      }
    }
  }
  return -1;
}

function _validateAndMapHeaders(sh, schema, defaultHeaders) {
  var lastR = sh.getLastRow();
  var lastC = Math.max(sh.getLastColumn(), defaultHeaders.length);
  if (lastR === 0) {
    sh.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    lastR = 1;
    lastC = defaultHeaders.length;
  }
  var values = sh.getRange(1, 1, lastR, lastC).getValues();
  var rawHeaderRow = values[0] || [];
  var isHeaderBlank = true;
  for (var b = 0; b < rawHeaderRow.length; b++) {
    if (String(rawHeaderRow[b] || "").trim() !== "") {
      isHeaderBlank = false;
      break;
    }
  }
  if (isHeaderBlank) {
    sh.getRange(1, 1, 1, defaultHeaders.length).setValues([defaultHeaders]);
    values = sh.getRange(1, 1, lastR, Math.max(lastC, defaultHeaders.length)).getValues();
    rawHeaderRow = values[0] || [];
  }

  var normalizedHeaders = rawHeaderRow.map(function(h) {
    return String(h || "").trim().replace(/\\s+/g, " ").toLowerCase();
  });

  var cols = {};
  var usedIndices = {};
  var missing = [];

  for (var s = 0; s < schema.length; s++) {
    var spec = schema[s];
    var idx = _matchHeaderIndex(normalizedHeaders, spec, usedIndices);
    if (idx === -1) {
      if (spec.required) {
        missing.push(defaultHeaders[s] || spec.key);
      }
    } else {
      cols[spec.key] = idx;
      usedIndices[idx] = true;
    }
  }

  if (missing.length > 0) {
    throw _makeError(
      "INVALID_HEADERS",
      'Incompatible sheet headers in "' +
        sh.getName() +
        '". Missing required columns: [' +
        missing.join(", ") +
        "]. Found headers: [" +
        rawHeaderRow.map(function(x) { return String(x || ""); }).join(", ") +
        "]."
    );
  }

  var maxMapped = defaultHeaders.length - 1;
  for (var k in cols) {
    if (Object.prototype.hasOwnProperty.call(cols, k) && cols[k] > maxMapped) {
      maxMapped = cols[k];
    }
  }

  return {
    sheet: sh,
    lastR: lastR,
    lastC: lastC,
    writeWidth: Math.max(lastC, maxMapped + 1),
    values: values,
    cols: cols
  };
}

function _buildMappedRow(headerInfo, fieldValues, existingRow) {
  var width = headerInfo.writeWidth;
  var out = new Array(width);
  for (var c = 0; c < width; c++) {
    out[c] = existingRow && c < existingRow.length ? existingRow[c] : "";
  }
  for (var key in fieldValues) {
    if (!Object.prototype.hasOwnProperty.call(fieldValues, key)) continue;
    var colIdx = headerInfo.cols[key];
    if (colIdx !== undefined && colIdx >= 0 && colIdx < width) {
      out[colIdx] = fieldValues[key];
    }
  }
  return out;
}

function _writeMappedRow(sh, rowNum, headerInfo, fieldValues, existingRow) {
  var rowArray = _buildMappedRow(headerInfo, fieldValues, existingRow);
  sh.getRange(rowNum, 1, 1, rowArray.length).setValues([rowArray]);
  return rowArray;
}

function _findLastValidRowFromValues(values, colIndicesToCheck) {
  if (!values || values.length < 2) return 1;
  for (var r = values.length - 1; r >= 1; r--) {
    var row = values[r];
    if (!row) continue;
    var hasData = false;
    for (var c = 0; c < colIndicesToCheck.length; c++) {
      var idx = colIndicesToCheck[c];
      if (idx >= 0 && idx < row.length && String(row[idx] || "").trim() !== "") {
        hasData = true;
        break;
      }
    }
    if (hasData) return r + 1;
  }
  return 1;
}

function _getLastValidRow(sh, colIndicesToCheck, cachedInfo) {
  if (cachedInfo && cachedInfo.values) {
    return _findLastValidRowFromValues(cachedInfo.values, colIndicesToCheck);
  }
  var lastR = sh.getLastRow();
  if (lastR < 2) return 1;
  var lastC = Math.max(sh.getLastColumn(), 1);
  var values = sh.getRange(1, 1, lastR, lastC).getValues();
  return _findLastValidRowFromValues(values, colIndicesToCheck);
}

function _appendMappedRow(sh, colIndicesToCheck, headerInfo, fieldValues) {
  var targetRow = _getLastValidRow(sh, colIndicesToCheck, headerInfo) + 1;
  var rowArray = _buildMappedRow(headerInfo, fieldValues, null);
  sh.getRange(targetRow, 1, 1, rowArray.length).setValues([rowArray]);
  if (headerInfo && headerInfo.values) {
    while (headerInfo.values.length < targetRow - 1) {
      headerInfo.values.push([]);
    }
    headerInfo.values[targetRow - 1] = rowArray;
  }
  return targetRow;
}

function _batchAppendRows(sh, colIndicesToCheck, headerInfo, rowArrays) {
  if (!rowArrays || rowArrays.length === 0) return 0;
  var startRow = _getLastValidRow(sh, colIndicesToCheck, headerInfo) + 1;
  var width = rowArrays[0].length;
  sh.getRange(startRow, 1, rowArrays.length, width).setValues(rowArrays);
  if (headerInfo && headerInfo.values) {
    while (headerInfo.values.length < startRow - 1) {
      headerInfo.values.push([]);
    }
    for (var i = 0; i < rowArrays.length; i++) {
      headerInfo.values[startRow - 1 + i] = rowArrays[i];
    }
  }
  return rowArrays.length;
}

function _writeContiguousDirtyRows(sh, valuesMatrix, dirtyRowNums, writeWidth) {
  if (!dirtyRowNums || dirtyRowNums.length === 0) return;
  var seen = {};
  var sorted = [];
  for (var i = 0; i < dirtyRowNums.length; i++) {
    var rn = dirtyRowNums[i];
    if (rn >= 2 && !seen[rn]) {
      seen[rn] = true;
      sorted.push(rn);
    }
  }
  if (sorted.length === 0) return;
  sorted.sort(function(a, b) { return a - b; });

  var blockStart = sorted[0];
  var blockEnd = sorted[0];
  for (var k = 1; k <= sorted.length; k++) {
    var cur = k < sorted.length ? sorted[k] : -1;
    if (cur === blockEnd + 1) {
      blockEnd = cur;
      continue;
    }
    var count = blockEnd - blockStart + 1;
    var blockRows = [];
    for (var r = blockStart; r <= blockEnd; r++) {
      var src = valuesMatrix[r - 1] || [];
      var padded = new Array(writeWidth);
      for (var c = 0; c < writeWidth; c++) {
        padded[c] = c < src.length ? src[c] : "";
      }
      blockRows.push(padded);
    }
    sh.getRange(blockStart, 1, count, writeWidth).setValues(blockRows);
    if (cur !== -1) {
      blockStart = cur;
      blockEnd = cur;
    }
  }
}

// ============================================================================
// PRODUCT ID UNIQUENESS ACROSS ACTIVE, CATEGORY SHEETS, AND ARCHIVED PRODUCTS
// ============================================================================

function _scanUsedIdsFromInfo(info, idKey, used, maxNumRef) {
  if (!info || !info.values) return;
  var idCol = info.cols[idKey];
  if (idCol === undefined || idCol < 0) return;
  for (var r = 1; r < info.values.length; r++) {
    var rawId = String(info.values[r][idCol] || "").trim();
    if (rawId) {
      used[rawId.toLowerCase()] = true;
      var m = rawId.match(/^DX-?(\\d+)$/i);
      if (m) {
        var n = parseInt(m[1], 10);
        if (!isNaN(n) && n > maxNumRef.value) maxNumRef.value = n;
      }
    }
  }
}

function _buildIdRegistryFromInfos(allInfo, arcInfo, catInfos) {
  var used = {};
  var maxNumRef = { value: 0 };
  _scanUsedIdsFromInfo(allInfo, "id", used, maxNumRef);
  _scanUsedIdsFromInfo(arcInfo, "id", used, maxNumRef);
  if (catInfos && catInfos.length) {
    for (var i = 0; i < catInfos.length; i++) {
      _scanUsedIdsFromInfo(catInfos[i], "id", used, maxNumRef);
    }
  }
  return { used: used, maxNum: maxNumRef.value };
}

function _collectAllUsedProductIds(ss) {
  var allProd = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
  var allInfo = _validateAndMapHeaders(allProd, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);

  var arcSh = _ensureSheet(ss, ["ARCHIVED PRODUCTS", "Archived Products"], ARCHIVED_HEADERS, "#1e1b4b", "#f43f5e");
  var arcInfo = _validateAndMapHeaders(arcSh, ARCHIVED_HEADER_SCHEMA, ARCHIVED_HEADERS);

  var catInfos = [];
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var sName = sheets[i].getName().trim().toLowerCase();
    if (SYSTEM_TABS[sName]) continue;
    try {
      catInfos.push(_validateAndMapHeaders(sheets[i], PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS));
    } catch (e) {
      // Non-product utility tab ignored during ID scan
    }
  }

  return _buildIdRegistryFromInfos(allInfo, arcInfo, catInfos);
}

function _generateUniqueProductId(ss, preferredId, registry) {
  var state = registry || _collectAllUsedProductIds(ss);
  var cleanPref = String(preferredId || "").trim();
  if (cleanPref && !state.used[cleanPref.toLowerCase()]) {
    state.used[cleanPref.toLowerCase()] = true;
    var pm = cleanPref.match(/^DX-?(\\d+)$/i);
    if (pm) {
      var pn = parseInt(pm[1], 10);
      if (!isNaN(pn) && pn > state.maxNum) state.maxNum = pn;
    }
    return cleanPref;
  }
  var nextNum = state.maxNum + 1;
  var cand = "DX-" + ("000000" + nextNum).slice(-6);
  while (state.used[cand.toLowerCase()]) {
    nextNum++;
    cand = "DX-" + ("000000" + nextNum).slice(-6);
  }
  state.maxNum = nextNum;
  state.used[cand.toLowerCase()] = true;
  return cand;
}

function _rowToProductObject(row, rIndex, cols, fallbackCat) {
  var name = String(row[cols.name] || "").trim();
  if (!name || name.toLowerCase() === "product name") return null;
  var cat = String(row[cols.cat] || fallbackCat || "").trim();
  var d = _toNumber(row[cols.d], 0);
  var yuan = _toNumber(row[cols.yuan], 0);
  var usd = _toNumber(row[cols.usd], d > 0 ? Number((d / 3.67).toFixed(2)) : 0);
  var sales = _toNumber(row[cols.salesPrice], usd);
  var id = String(row[cols.id] || "").trim();
  var company = String(row[cols.company] || "").trim();
  var shipRaw = row[cols.shippingMethod];
  var originRaw = row[cols.origin];
  var dateAdded = row[cols.date] !== undefined && String(row[cols.date] || "").trim() !== "" ? _isoDate(row[cols.date]) : "";

  return {
    rowNumber: rIndex + 1,
    id: id,
    name: name,
    cat: cat,
    d: d,
    yuan: yuan,
    usd: usd,
    salesPrice: sales,
    salesPriceD: Number((sales * 3.67).toFixed(1)),
    companyName: company || undefined,
    company: company || "",
    shippingMethod: _toAppShippingMethod(shipRaw),
    shippingLabel: _formatShipLabel(shipRaw),
    origin: _formatOriginLabel(originRaw),
    purchaseDate: dateAdded,
    date: dateAdded,
    expense: 0
  };
}

function _readProductsFromInfo(info, sheetName) {
  var list = [];
  var fallbackCat = SYSTEM_TABS[String(sheetName || "").trim().toLowerCase()] ? "General Spare Parts" : String(sheetName || "").trim();
  for (var r = 1; r < info.values.length; r++) {
    var obj = _rowToProductObject(info.values[r], r, info.cols, fallbackCat);
    if (!obj) continue;
    list.push(obj);
  }
  return list;
}

function _readProductsFromSheet(sh) {
  var info = _validateAndMapHeaders(sh, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
  return _readProductsFromInfo(info, sh.getName());
}

function _readArchivedFromInfo(info) {
  var cols = info.cols;
  var out = [];
  for (var r = 1; r < info.values.length; r++) {
    var row = info.values[r];
    var name = String(row[cols.name] || "").trim();
    if (!name || name.toLowerCase() === "product name") continue;
    var sales = _toNumber(row[cols.salesPrice], 0);
    out.push({
      rowNumber: r + 1,
      id: String(row[cols.id] || "").trim(),
      name: name,
      cat: String(row[cols.cat] || "").trim(),
      d: _toNumber(row[cols.d], 0),
      yuan: _toNumber(row[cols.yuan], 0),
      usd: _toNumber(row[cols.usd], 0),
      salesPrice: sales,
      salesPriceD: Number((sales * 3.67).toFixed(1)),
      companyName: String(row[cols.company] || "").trim() || undefined,
      shippingMethod: _toAppShippingMethod(row[cols.shippingMethod]),
      origin: _formatOriginLabel(row[cols.origin]),
      purchaseDate: row[cols.date] ? _isoDate(row[cols.date]) : "",
      archived: true,
      archivedAt: row[cols.archivedAt] ? _isoDate(row[cols.archivedAt]) : "",
      expense: 0
    });
  }
  return out;
}

function _readArchivedFromSheet(ss) {
  var sh = _ensureSheet(ss, ["ARCHIVED PRODUCTS", "Archived Products"], ARCHIVED_HEADERS, "#1e1b4b", "#f43f5e");
  var info = _validateAndMapHeaders(sh, ARCHIVED_HEADER_SCHEMA, ARCHIVED_HEADERS);
  return _readArchivedFromInfo(info);
}

function _readCompaniesFromSheet(ss) {
  var sh = _ensureSheet(ss, ["REGISTERED COMPANIES", "Companies", "Register Companies", "Shirkadaha"], REGISTERED_COMPANIES_HEADERS);
  var info = _validateAndMapHeaders(sh, COMPANY_HEADER_SCHEMA, REGISTERED_COMPANIES_HEADERS);
  var cols = info.cols;
  var list = [];
  for (var r = 1; r < info.values.length; r++) {
    var row = info.values[r];
    var name = String(row[cols.name] || "").trim();
    if (!name || name.toLowerCase() === "company name") continue;
    var rawStatus = String(row[cols.status] || "active").trim().toLowerCase();
    var status = rawStatus === "archived" ? "archived" : (rawStatus === "preferred" ? "preferred" : (rawStatus === "verified" ? "verified" : "active"));
    list.push({
      rowNumber: r + 1,
      id: "comp-" + r,
      name: name,
      phoneNo: String(row[cols.phoneNo] || "").trim().replace(/^'/, ""),
      whatsappNo: String(row[cols.whatsappNo] || "").trim().replace(/^'/, ""),
      location: String(row[cols.location] || "").trim(),
      category: String(row[cols.category] || "").trim(),
      contactPerson: String(row[cols.contactPerson] || "").trim(),
      status: status,
      note: String(row[cols.note] || "").trim(),
      createdAt: row[cols.createdAt] ? _isoDate(row[cols.createdAt]) : ""
    });
  }
  return list;
}

function _parsePriceFieldFromMovement(movementTypeStr) {
  var s = String(movementTypeStr || "").toLowerCase();
  if (s.indexOf("[yuan") !== -1 || s.indexOf("yuan ¥") !== -1 || s.indexOf("cny") !== -1 || s.indexOf("rmb") !== -1) {
    return { priceField: "yuan", currency: "CNY" };
  }
  if (s.indexOf("[usd+]") !== -1 || s.indexOf("usd+") !== -1) {
    return { priceField: "usd", currency: "USD" };
  }
  if (s.indexOf("[sales") !== -1 || s.indexOf("sales $") !== -1 || s.indexOf("sales price") !== -1) {
    return { priceField: "salesPrice", currency: "USD" };
  }
  return { priceField: "d", currency: "AED" };
}

function _readPriceTrackerFromSheet(ss) {
  var sh = _ensureSheet(ss, ["Price Tracker", "PRICE TRACKER", "Tracker"], PRICE_TRACKER_HEADERS);
  var info = _validateAndMapHeaders(sh, PRICE_TRACKER_HEADER_SCHEMA, PRICE_TRACKER_HEADERS);
  var cols = info.cols;
  var list = [];
  for (var r = 1; r < info.values.length; r++) {
    var row = info.values[r];
    var name = String(row[cols.name] || "").trim();
    if (!name || name.toLowerCase() === "product name") continue;
    var movementLabel = String(row[cols.movementType] || "");
    var rawType = movementLabel.toLowerCase();
    var mType = rawType.indexOf("increase") !== -1 ? "increase" : (rawType.indexOf("decrease") !== -1 ? "decrease" : "new");
    var parsedField = _parsePriceFieldFromMovement(movementLabel);

    var oldVal = _toNumber(row[cols.oldPrice], 0);
    var newVal = _toNumber(row[cols.newPrice], 0);
    var deltaVal = _toNumber(row[cols.delta], Number((newVal - oldVal).toFixed(2)));
    var pct = _toNumber(row[cols.percentage], 0);

    var oldD = 0;
    var newD = 0;
    var oldUsd = 0;
    var newUsd = 0;
    var deltaD = 0;

    if (parsedField.priceField === "d") {
      oldD = oldVal;
      newD = newVal;
      deltaD = deltaVal;
      oldUsd = Number((oldVal / 3.67).toFixed(2));
      newUsd = Number((newVal / 3.67).toFixed(2));
    } else if (parsedField.priceField === "usd" || parsedField.priceField === "salesPrice") {
      // Preserve exact USD values — never divide or treat as AED
      oldUsd = oldVal;
      newUsd = newVal;
    } else {
      // Yuan ¥ — never convert as AED or divide by 3.67
      oldD = 0;
      newD = 0;
      oldUsd = 0;
      newUsd = 0;
      deltaD = 0;
    }

    list.push({
      id: "pc-" + r,
      date: row[cols.date] ? _isoDate(row[cols.date]) : "",
      name: name,
      cat: String(row[cols.cat] || "").trim(),
      type: mType,
      priceField: parsedField.priceField,
      currency: parsedField.currency,
      oldValue: oldVal,
      newValue: newVal,
      deltaValue: deltaVal,
      oldD: oldD,
      newD: newD,
      oldUsd: oldUsd,
      newUsd: newUsd,
      deltaD: deltaD,
      percentage: pct,
      note: String(row[cols.note] || "").trim()
    });
  }
  return list.reverse();
}

function _readPhotosFromSheet(ss) {
  var sh = _ensureSheet(ss, ["Photos", "Photo", "Sawiro"], PHOTOS_HEADERS, "#0b1324", "#34d399");
  var info = _validateAndMapHeaders(sh, PHOTOS_HEADER_SCHEMA, PHOTOS_HEADERS);
  var cols = info.cols;
  var list = [];
  for (var r = 1; r < info.values.length; r++) {
    var row = info.values[r];
    var name = String(row[cols.name] || "").trim();
    if (!name || name.toLowerCase() === "photo name" || name.toLowerCase() === "name") continue;
    var url = String(row[cols.url] || "").trim();
    list.push({
      rowNumber: r + 1,
      id: "photo-" + r,
      name: name,
      url: url,
      link: url,
      description: String(row[cols.description] || "").trim(),
      brand: String(row[cols.brand] || "").trim(),
      createdAt: row[cols.createdAt] ? _isoDate(row[cols.createdAt]) : ""
    });
  }
  return list;
}

function _readCompatFromSheet(ss) {
  var sh = _ensureSheet(ss, ["Compatible LCDs", "Compatibility", "Fits"], COMPAT_HEADERS, "#0b1324", "#f59e0b");
  var info = _validateAndMapHeaders(sh, COMPAT_HEADER_SCHEMA, COMPAT_HEADERS);
  var cols = info.cols;
  var list = [];
  for (var r = 1; r < info.values.length; r++) {
    var row = info.values[r];
    var lcd = String(row[cols.lcd] || "").trim();
    if (!lcd || lcd.toLowerCase() === "main model (lcd)" || lcd.toLowerCase() === "lcd") continue;
    list.push({
      rowNumber: r + 1,
      id: "compat-" + r,
      lcd: lcd,
      fits: String(row[cols.fits] || "").trim(),
      note: String(row[cols.note] || "").trim()
    });
  }
  return list;
}

function _readSettingsMap(ss) {
  var sh = _ensureSheet(ss, ["SETTINGS", "Settings"], SETTINGS_HEADERS);
  var info = _validateAndMapHeaders(sh, SETTINGS_HEADER_SCHEMA, SETTINGS_HEADERS);
  var cols = info.cols;
  var map = {
    yuan_rate: "7.23",
    air_cargo_rate: "0.65",
    sea_cargo_rate: "0.2",
    expense_rate: "0",
    sync_interval_sec: "60"
  };
  for (var r = 1; r < info.values.length; r++) {
    var k = String(info.values[r][cols.key] || "").trim();
    if (k && k !== "last_price_snapshot") {
      map[k] = String(info.values[r][cols.value] || "");
    }
  }
  return map;
}

function _writeSettingKey(ss, key, value, updatedBy) {
  var sh = _ensureSheet(ss, ["SETTINGS", "Settings"], SETTINGS_HEADERS);
  var info = _validateAndMapHeaders(sh, SETTINGS_HEADER_SCHEMA, SETTINGS_HEADERS);
  var cols = info.cols;
  var nowIso = new Date().toISOString();
  var cleanVal = _sanitizeCell(String(value));
  for (var r = 1; r < info.values.length; r++) {
    if (String(info.values[r][cols.key] || "").trim() === key) {
      _writeMappedRow(sh, r + 1, info, {
        key: _sanitizeCell(key),
        value: cleanVal,
        updatedAt: nowIso,
        updatedBy: updatedBy || "app"
      }, info.values[r]);
      return;
    }
  }
  _appendMappedRow(sh, [cols.key, cols.value], info, {
    key: _sanitizeCell(key),
    value: cleanVal,
    updatedAt: nowIso,
    updatedBy: updatedBy || "app"
  });
}

// ============================================================================
// DEDICATED "PRICE SNAPSHOTS" SYSTEM SHEET (1 Row Per Product ID)
// ============================================================================

function _readPriceSnapshotsMap(ss) {
  var sh = _ensureSheet(ss, ["PRICE SNAPSHOTS", "Price Snapshots"], PRICE_SNAPSHOTS_HEADERS, "#0f172a", "#a78bfa");
  var info = _validateAndMapHeaders(sh, PRICE_SNAPSHOTS_HEADER_SCHEMA, PRICE_SNAPSHOTS_HEADERS);
  var cols = info.cols;
  var map = {};
  var count = 0;
  for (var r = 1; r < info.values.length; r++) {
    var row = info.values[r];
    var id = String(row[cols.id] || "").trim();
    if (!id) continue;
    map[id.toLowerCase()] = {
      rowNumber: r + 1,
      id: id,
      name: String(row[cols.name] || "").trim(),
      cat: String(row[cols.cat] || "").trim(),
      company: String(row[cols.company] || "").trim(),
      shippingMethod: _formatShipLabel(row[cols.shippingMethod]),
      origin: _formatOriginLabel(row[cols.origin]),
      d: _toNumber(row[cols.d], 0),
      yuan: _toNumber(row[cols.yuan], 0),
      usd: _toNumber(row[cols.usd], 0),
      salesPrice: _toNumber(row[cols.salesPrice], 0),
      lastUpdated: String(row[cols.lastUpdated] || "")
    };
    count++;
  }
  return { sheet: sh, info: info, map: map, count: count };
}

function _snapshotFieldsForProduct(pObj, nowIso) {
  return {
    id: _sanitizeCell(pObj.id),
    name: _sanitizeCell(pObj.name),
    cat: _sanitizeCell(pObj.cat || ""),
    company: _sanitizeCell(pObj.company || pObj.companyName || ""),
    shippingMethod: _formatShipLabel(pObj.shippingLabel !== undefined ? pObj.shippingLabel : pObj.shippingMethod),
    origin: _formatOriginLabel(pObj.origin),
    d: _toNumber(pObj.d, 0),
    yuan: _toNumber(pObj.yuan, 0),
    usd: _toNumber(pObj.usd, 0),
    salesPrice: _toNumber(pObj.salesPrice, 0),
    lastUpdated: nowIso || new Date().toISOString()
  };
}

function _snapshotEqualsProduct(snap, pObj) {
  if (!snap || !pObj) return false;
  var pComp = String(pObj.company || pObj.companyName || "").trim();
  var pShip = _formatShipLabel(pObj.shippingLabel !== undefined ? pObj.shippingLabel : pObj.shippingMethod);
  var pOrigin = _formatOriginLabel(pObj.origin);
  return (
    snap.name === String(pObj.name || "").trim() &&
    snap.cat === String(pObj.cat || "").trim() &&
    snap.company === pComp &&
    _normShip(snap.shippingMethod) === _normShip(pShip) &&
    snap.origin === pOrigin &&
    Math.abs(_toNumber(snap.d, 0) - _toNumber(pObj.d, 0)) < 0.005 &&
    Math.abs(_toNumber(snap.yuan, 0) - _toNumber(pObj.yuan, 0)) < 0.005 &&
    Math.abs(_toNumber(snap.usd, 0) - _toNumber(pObj.usd, 0)) < 0.005 &&
    Math.abs(_toNumber(snap.salesPrice, 0) - _toNumber(pObj.salesPrice, 0)) < 0.005
  );
}

function _upsertPriceSnapshotRow(ss, pObj) {
  if (!pObj || !pObj.id) return;
  var snapState = _readPriceSnapshotsMap(ss);
  var existing = snapState.map[String(pObj.id).trim().toLowerCase()];
  var fields = _snapshotFieldsForProduct(pObj, new Date().toISOString());
  if (existing) {
    if (_snapshotEqualsProduct(existing, pObj)) return;
    _writeMappedRow(snapState.sheet, existing.rowNumber, snapState.info, fields, snapState.info.values[existing.rowNumber - 1]);
  } else {
    _appendMappedRow(snapState.sheet, [snapState.info.cols.id, snapState.info.cols.name], snapState.info, fields);
  }
}

function _removePriceSnapshotRow(ss, id) {
  if (!id) return false;
  var snapState = _readPriceSnapshotsMap(ss);
  var target = String(id).trim().toLowerCase();
  var idCol = snapState.info.cols.id;
  var removed = false;
  for (var r = snapState.info.values.length - 1; r >= 1; r--) {
    if (String(snapState.info.values[r][idCol] || "").trim().toLowerCase() === target) {
      snapState.sheet.deleteRow(r + 1);
      removed = true;
    }
  }
  return removed;
}

function _syncAllPriceSnapshotRows(ss, productsList, preloadedSnapState) {
  var snapState = preloadedSnapState || _readPriceSnapshotsMap(ss);
  var info = snapState.info;
  var sh = snapState.sheet;
  var nowIso = new Date().toISOString();

  var activeById = {};
  for (var i = 0; i < productsList.length; i++) {
    var p = productsList[i];
    if (p && p.id) activeById[String(p.id).trim().toLowerCase()] = p;
  }

  // Delete snapshot rows whose IDs are no longer active and update in-memory map without re-reading sheet
  var idCol = info.cols.id;
  var hasDeletions = false;
  for (var r = info.values.length - 1; r >= 1; r--) {
    var rid = String(info.values[r][idCol] || "").trim().toLowerCase();
    if (!rid || !activeById[rid]) {
      sh.deleteRow(r + 1);
      info.values.splice(r, 1);
      hasDeletions = true;
    }
  }

  // Rebuild lookup indices in memory if deletions shifted row indices
  var cols = info.cols;
  var mapById = snapState.map;
  if (hasDeletions) {
    mapById = {};
    for (var rr = 1; rr < info.values.length; rr++) {
      var row = info.values[rr];
      var idVal = String(row[cols.id] || "").trim();
      if (!idVal) continue;
      mapById[idVal.toLowerCase()] = {
        rowNumber: rr + 1,
        id: idVal,
        name: String(row[cols.name] || "").trim(),
        cat: String(row[cols.cat] || "").trim(),
        company: String(row[cols.company] || "").trim(),
        shippingMethod: _formatShipLabel(row[cols.shippingMethod]),
        origin: _formatOriginLabel(row[cols.origin]),
        d: _toNumber(row[cols.d], 0),
        yuan: _toNumber(row[cols.yuan], 0),
        usd: _toNumber(row[cols.usd], 0),
        salesPrice: _toNumber(row[cols.salesPrice], 0),
        lastUpdated: String(row[cols.lastUpdated] || "")
      };
    }
  }

  var dirtyRowNums = [];
  var rowsToAppend = [];
  for (var j = 0; j < productsList.length; j++) {
    var prod = productsList[j];
    if (!prod || !prod.id) continue;
    var key = String(prod.id).trim().toLowerCase();
    var existing = mapById[key];
    var fields = _snapshotFieldsForProduct(prod, nowIso);
    if (existing) {
      if (!_snapshotEqualsProduct(existing, prod)) {
        info.values[existing.rowNumber - 1] = _buildMappedRow(info, fields, info.values[existing.rowNumber - 1]);
        dirtyRowNums.push(existing.rowNumber);
      }
    } else {
      rowsToAppend.push(_buildMappedRow(info, fields, null));
    }
  }

  if (dirtyRowNums.length > 0) {
    _writeContiguousDirtyRows(sh, info.values, dirtyRowNums, info.writeWidth);
  }
  if (rowsToAppend.length > 0) {
    _batchAppendRows(sh, [cols.id, cols.name], info, rowsToAppend);
  }
}

function _buildPriceTrackerEntryFieldsList(oldObj, newObj, sourceNote, nowStr) {
  var fields = [
    { key: "d", label: "Price D (AED)", oldV: _toNumber(oldObj.d, 0), newV: _toNumber(newObj.d, 0) },
    { key: "yuan", label: "Yuan ¥", oldV: _toNumber(oldObj.yuan, 0), newV: _toNumber(newObj.yuan, 0) },
    { key: "usd", label: "USD+", oldV: _toNumber(oldObj.usd, 0), newV: _toNumber(newObj.usd, 0) },
    { key: "salesPrice", label: "Sales $", oldV: _toNumber(oldObj.salesPrice, 0), newV: _toNumber(newObj.salesPrice, 0) }
  ];
  var supplier = newObj.company || newObj.companyName || "";
  var out = [];
  for (var i = 0; i < fields.length; i++) {
    var f = fields[i];
    if (Math.abs(f.newV - f.oldV) >= 0.01) {
      var delta = Number((f.newV - f.oldV).toFixed(2));
      var pct = f.oldV > 0 ? Number((((f.newV - f.oldV) / f.oldV) * 100).toFixed(1)) : 100;
      var moveLabel = (f.newV >= f.oldV ? "Price Increase" : "Price Decrease") + " [" + f.label + "]";
      out.push({
        date: nowStr,
        name: _sanitizeCell(newObj.name),
        cat: _sanitizeCell(newObj.cat || ""),
        movementType: moveLabel,
        oldPrice: f.oldV,
        newPrice: f.newV,
        delta: delta,
        percentage: pct,
        note: _sanitizeCell((sourceNote || "Updated") + (supplier ? " | " + supplier : ""))
      });
    }
  }
  return out;
}

function _flushPriceTrackerFieldEntries(ss, fieldEntriesList) {
  if (!fieldEntriesList || fieldEntriesList.length === 0) return 0;
  var ptSheet = _ensureSheet(ss, ["Price Tracker", "PRICE TRACKER", "Tracker"], PRICE_TRACKER_HEADERS);
  var info = _validateAndMapHeaders(ptSheet, PRICE_TRACKER_HEADER_SCHEMA, PRICE_TRACKER_HEADERS);
  var rows = [];
  for (var i = 0; i < fieldEntriesList.length; i++) {
    rows.push(_buildMappedRow(info, fieldEntriesList[i], null));
  }
  _batchAppendRows(ptSheet, [info.cols.date, info.cols.name], info, rows);
  return rows.length;
}

function _appendPriceTrackerEntries(ss, oldObj, newObj, sourceNote, trackerCollector) {
  var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "UTC", "yyyy-MM-dd HH:mm");
  var entries = _buildPriceTrackerEntryFieldsList(oldObj, newObj, sourceNote, nowStr);
  if (entries.length === 0) return 0;
  if (trackerCollector) {
    for (var i = 0; i < entries.length; i++) {
      trackerCollector.push(entries[i]);
    }
    return entries.length;
  }
  return _flushPriceTrackerFieldEntries(ss, entries);
}

function _appendSyncLog(ss, source, action, status, summary, conflictsCount, details) {
  var sh = _ensureSheet(ss, ["SYNC LOG", "Sync Log"], SYNC_LOG_HEADERS);
  var info = _validateAndMapHeaders(sh, SYNC_LOG_HEADER_SCHEMA, SYNC_LOG_HEADERS);
  _appendMappedRow(sh, [info.cols.timestamp, info.cols.source, info.cols.action], info, {
    timestamp: new Date().toISOString(),
    source: _sanitizeCell(source || "api"),
    action: _sanitizeCell(action || "sync"),
    status: _sanitizeCell(status || "OK"),
    summary: _sanitizeCell(summary || ""),
    conflicts: conflictsCount || 0,
    details: _sanitizeCell(details || "")
  });
}

// ============================================================================
// SAFE TWO-WAY CATEGORY TAB SYNCHRONIZATION (Immutable IDs, Loop-Free)
// ============================================================================

function _findMatchingCategoryTab(ss, catName) {
  if (!catName) return null;
  var targetNorm = String(catName).trim().replace(/[\\/\\\\?*\\[\\]:]/g, "_").replace(/\\s+/g, "_").toLowerCase();
  var targetRaw = String(catName).trim().toLowerCase();
  var sheets = ss.getSheets();
  for (var i = 0; i < sheets.length; i++) {
    var sName = sheets[i].getName().trim();
    var sLower = sName.toLowerCase();
    if (SYSTEM_TABS[sLower]) continue;
    var sNorm = sLower.replace(/\\s+/g, "_");
    if (sLower === targetRaw || sNorm === targetNorm) {
      return sheets[i];
    }
  }
  return null;
}

function _productFieldsForWrite(productRowObj) {
  return {
    id: _sanitizeCell(productRowObj.id),
    name: _sanitizeCell(productRowObj.name),
    cat: _sanitizeCell(productRowObj.cat || ""),
    d: _toNumber(productRowObj.d, 0),
    yuan: _toNumber(productRowObj.yuan, 0),
    usd: _toNumber(productRowObj.usd, 0),
    salesPrice: _toNumber(productRowObj.salesPrice, 0),
    company: _sanitizeCell(productRowObj.company || productRowObj.companyName || ""),
    shippingMethod: _formatShipLabel(productRowObj.shippingLabel !== undefined ? productRowObj.shippingLabel : productRowObj.shippingMethod),
    origin: _formatOriginLabel(productRowObj.origin),
    date: productRowObj.date || productRowObj.purchaseDate ? _isoDate(productRowObj.date || productRowObj.purchaseDate) : ""
  };
}

function _productRowDiffers(row, cols, pObj) {
  var pFields = _productFieldsForWrite(pObj);
  var rId = String(row[cols.id] || "").trim();
  var rName = String(row[cols.name] || "").trim();
  var rCat = String(row[cols.cat] || "").trim();
  var rComp = String(row[cols.company] || "").trim();
  var rShip = _formatShipLabel(row[cols.shippingMethod]);
  var rOrig = _formatOriginLabel(row[cols.origin]);
  var rDate = row[cols.date] ? _isoDate(row[cols.date]) : "";
  return (
    rId !== String(pFields.id).trim() ||
    rName !== String(pFields.name).trim() ||
    rCat !== String(pFields.cat).trim() ||
    Math.abs(_toNumber(row[cols.d], 0) - pFields.d) >= 0.005 ||
    Math.abs(_toNumber(row[cols.yuan], 0) - pFields.yuan) >= 0.005 ||
    Math.abs(_toNumber(row[cols.usd], 0) - pFields.usd) >= 0.005 ||
    Math.abs(_toNumber(row[cols.salesPrice], 0) - pFields.salesPrice) >= 0.005 ||
    rComp !== String(pFields.company).trim() ||
    _normShip(rShip) !== _normShip(pFields.shippingMethod) ||
    rOrig !== pFields.origin ||
    rDate !== pFields.date
  );
}

function _removeProductFromSheetById(sh, id) {
  if (!sh || !id || sh.getLastRow() < 2) return false;
  var info = _validateAndMapHeaders(sh, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
  var target = String(id).trim().toLowerCase();
  var removed = false;
  for (var r = info.values.length - 1; r >= 1; r--) {
    if (String(info.values[r][info.cols.id] || "").trim().toLowerCase() === target) {
      sh.deleteRow(r + 1);
      removed = true;
    }
  }
  return removed;
}

function _syncCategoryTabsForProduct(ss, productRowObj, oldCat, removeOnly) {
  if (oldCat && oldCat !== productRowObj.cat) {
    var oldSh = _findMatchingCategoryTab(ss, oldCat);
    if (oldSh) {
      _removeProductFromSheetById(oldSh, productRowObj.id);
    }
  }
  var catSh = _findMatchingCategoryTab(ss, productRowObj.cat);
  if (!catSh) return;
  if (removeOnly) {
    _removeProductFromSheetById(catSh, productRowObj.id);
    return;
  }
  var info = _validateAndMapHeaders(catSh, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
  var targetRow = -1;
  var dupRows = [];
  for (var r = 1; r < info.values.length; r++) {
    var rowId = String(info.values[r][info.cols.id] || "").trim().toLowerCase();
    if (rowId && rowId === String(productRowObj.id).trim().toLowerCase()) {
      if (targetRow === -1) {
        targetRow = r + 1;
      } else {
        dupRows.push(r + 1);
      }
    }
  }
  // Prune any duplicate rows with same ID inside that category sheet bottom-up
  for (var d = dupRows.length - 1; d >= 0; d--) {
    catSh.deleteRow(dupRows[d]);
  }
  var fields = _productFieldsForWrite(productRowObj);
  if (targetRow !== -1) {
    if (_productRowDiffers(info.values[targetRow - 1], info.cols, productRowObj)) {
      _writeMappedRow(catSh, targetRow, info, fields, info.values[targetRow - 1]);
    }
  } else {
    _appendMappedRow(catSh, [info.cols.id, info.cols.name], info, fields);
  }
}

function _listProductCategoryStates(ss, knownCategoryNamesMap) {
  var sheets = ss.getSheets();
  var out = [];
  for (var i = 0; i < sheets.length; i++) {
    var sh = sheets[i];
    var sName = sh.getName().trim();
    var sLower = sName.toLowerCase();
    if (SYSTEM_TABS[sLower]) continue;
    var sNorm = sLower.replace(/\\s+/g, "_");
    var matchesKnownCategory = Boolean(knownCategoryNamesMap && (knownCategoryNamesMap[sLower] || knownCategoryNamesMap[sNorm]));
    var info = null;
    if (matchesKnownCategory) {
      info = _validateAndMapHeaders(sh, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
    } else {
      try {
        info = _validateAndMapHeaders(sh, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      } catch (e) {
        info = null;
      }
    }
    if (info) {
      out.push({
        sheet: sh,
        name: sName,
        lower: sLower,
        norm: sNorm,
        info: info,
        dirtyRowNums: [],
        rowsToDelete: [],
        appendRows: [],
        idToRowIdx: {}
      });
    }
  }
  return out;
}

function _findMatchingCatState(catStates, catName) {
  if (!catName) return null;
  var targetNorm = String(catName).trim().replace(/[\\/\\\\?*\\[\\]:]/g, "_").replace(/\\s+/g, "_").toLowerCase();
  var targetRaw = String(catName).trim().toLowerCase();
  for (var i = 0; i < catStates.length; i++) {
    var st = catStates[i];
    if (st.lower === targetRaw || st.norm === targetNorm) {
      return st;
    }
  }
  return null;
}

function _reconcileAllProductAndCategoryTabs(ss) {
  var allProdSh = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
  var allInfo = _validateAndMapHeaders(allProdSh, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
  var snapState = _readPriceSnapshotsMap(ss);

  var arcSh = _ensureSheet(ss, ["ARCHIVED PRODUCTS", "Archived Products"], ARCHIVED_HEADERS, "#1e1b4b", "#f43f5e");
  var arcInfo = _validateAndMapHeaders(arcSh, ARCHIVED_HEADER_SCHEMA, ARCHIVED_HEADERS);
  var archivedList = _readArchivedFromInfo(arcInfo);
  var archivedById = {};
  for (var a = 0; a < archivedList.length; a++) {
    if (archivedList[a].id) archivedById[archivedList[a].id.toLowerCase()] = true;
  }

  var knownCats = {};
  var rawMasterObjs = [];
  for (var r0 = 1; r0 < allInfo.values.length; r0++) {
    var mPre = _rowToProductObject(allInfo.values[r0], r0, allInfo.cols, "");
    if (!mPre) continue;
    rawMasterObjs.push(mPre);
    if (mPre.cat) {
      knownCats[mPre.cat.toLowerCase()] = true;
      knownCats[mPre.cat.replace(/[\\/\\\\?*\\[\\]:]/g, "_").replace(/\\s+/g, "_").toLowerCase()] = true;
    }
  }

  // Single read pass across all existing category sheets
  var catStates = _listProductCategoryStates(ss, knownCats);
  var catInfos = [];
  for (var cs0 = 0; cs0 < catStates.length; cs0++) {
    catInfos.push(catStates[cs0].info);
  }
  var idRegistry = _buildIdRegistryFromInfos(allInfo, arcInfo, catInfos);

  var masterById = {};
  var masterByComposite = {};
  var allDirtyRowNums = [];
  var allAppendRows = [];
  var trackerCollector = [];
  var nowStr = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "UTC", "yyyy-MM-dd HH:mm");

  var conflictsCount = 0;
  var pulledUpCount = 0;
  var pushedDownCount = 0;
  var newFromCatCount = 0;
  var priceEditsCount = 0;

  for (var r = 0; r < rawMasterObjs.length; r++) {
    var mObj = rawMasterObjs[r];
    if (!mObj.id) {
      mObj.id = _generateUniqueProductId(ss, "", idRegistry);
      allInfo.values[mObj.rowNumber - 1] = _buildMappedRow(allInfo, _productFieldsForWrite(mObj), allInfo.values[mObj.rowNumber - 1]);
      allDirtyRowNums.push(mObj.rowNumber);
    }
    masterById[mObj.id.toLowerCase()] = mObj;
    var ck = _normKey(mObj.name) + "||" + _normKey(mObj.company) + "||" + _normShip(mObj.shippingMethod);
    masterByComposite[ck] = mObj;
  }

  // Pass 1: Process category sheets completely in memory and pull category-tab changes UP cleanly
  var pulledUpIds = {};

  for (var cs = 0; cs < catStates.length; cs++) {
    var catState = catStates[cs];
    var catInfo = catState.info;
    var seenIdsInTab = {};

    for (var cr = 1; cr < catInfo.values.length; cr++) {
      var cObj = _rowToProductObject(catInfo.values[cr], cr, catInfo.cols, catState.name);
      if (!cObj) continue;
      var cidLower = cObj.id ? cObj.id.toLowerCase() : "";
      var cKey = _normKey(cObj.name) + "||" + _normKey(cObj.company) + "||" + _normShip(cObj.shippingMethod);

      // Prevent duplicate same ID inside same category sheet
      if (cidLower && seenIdsInTab[cidLower]) {
        catState.rowsToDelete.push(cObj.rowNumber);
        continue;
      }

      // Remove stale archived products from category sheets instead of re-adding them
      if (cidLower && archivedById[cidLower] && !masterById[cidLower]) {
        catState.rowsToDelete.push(cObj.rowNumber);
        continue;
      }

      var masterMatch = cidLower ? masterById[cidLower] : null;
      if (!masterMatch && masterByComposite[cKey]) {
        // Link un-ID'd row to existing master ID without duplicating ALL PRODUCT
        masterMatch = masterByComposite[cKey];
        cObj.id = masterMatch.id;
        cidLower = masterMatch.id.toLowerCase();
        catInfo.values[cr] = _buildMappedRow(catInfo, { id: masterMatch.id }, catInfo.values[cr]);
        catState.dirtyRowNums.push(cObj.rowNumber);
      }

      if (masterMatch) {
        seenIdsInTab[cidLower] = true;
        catState.idToRowIdx[cidLower] = cr;
        if (_productRowDiffers(allInfo.values[masterMatch.rowNumber - 1], allInfo.cols, cObj)) {
          var baseline = snapState.map[cidLower];
          var masterChangedFromSnap = baseline ? !_snapshotEqualsProduct(baseline, masterMatch) : false;
          var catChangedFromSnap = baseline ? !_snapshotEqualsProduct(baseline, cObj) : false;

          if (catChangedFromSnap && !masterChangedFromSnap) {
            // Only the category tab was edited since last snapshot -> propagate UP to ALL PRODUCT
            priceEditsCount += _appendPriceTrackerEntries(ss, masterMatch, cObj, 'Category Tab Edit "' + catState.name + '"', trackerCollector);
            cObj.rowNumber = masterMatch.rowNumber;
            cObj.id = masterMatch.id;
            allInfo.values[masterMatch.rowNumber - 1] = _buildMappedRow(allInfo, _productFieldsForWrite(cObj), allInfo.values[masterMatch.rowNumber - 1]);
            allDirtyRowNums.push(masterMatch.rowNumber);
            masterById[cidLower] = cObj;
            pulledUpIds[cidLower] = true;
            pulledUpCount++;
          } else if (catChangedFromSnap && masterChangedFromSnap) {
            // Concurrent conflict -> ALL PRODUCT wins deterministically to stop ping-pong loops
            conflictsCount++;
          }
        }
      } else {
        // Brand-new product created directly inside a category tab -> insert into ALL PRODUCT
        var assignedId = _generateUniqueProductId(ss, cObj.id, idRegistry);
        cObj.id = assignedId;
        cidLower = assignedId.toLowerCase();
        seenIdsInTab[cidLower] = true;
        catState.idToRowIdx[cidLower] = cr;
        catInfo.values[cr] = _buildMappedRow(catInfo, { id: assignedId }, catInfo.values[cr]);
        catState.dirtyRowNums.push(cObj.rowNumber);

        var nextMasterRowNum = _findLastValidRowFromValues(allInfo.values, [allInfo.cols.id, allInfo.cols.name]) + 1 + allAppendRows.length;
        allAppendRows.push(_buildMappedRow(allInfo, _productFieldsForWrite(cObj), null));
        cObj.rowNumber = nextMasterRowNum;
        masterById[cidLower] = cObj;
        masterByComposite[cKey] = cObj;
        pulledUpIds[cidLower] = true;

        trackerCollector.push({
          date: nowStr,
          name: _sanitizeCell(cObj.name),
          cat: _sanitizeCell(cObj.cat),
          movementType: "New Product [Price D (AED)]",
          oldPrice: 0,
          newPrice: cObj.d,
          delta: cObj.d,
          percentage: 100,
          note: _sanitizeCell('Added in "' + catState.name + '" [' + assignedId + ']' + (cObj.company ? " | " + cObj.company : ""))
        });
        newFromCatCount++;
      }
    }
  }

  // Pass 2: Push authoritative ALL PRODUCT state down to matching category tabs IN MEMORY (zero nested sheet reads!)
  for (var pKey in masterById) {
    if (!Object.prototype.hasOwnProperty.call(masterById, pKey)) continue;
    var item = masterById[pKey];
    var pLower = item.id.toLowerCase();
    var targetCatState = _findMatchingCatState(catStates, item.cat);

    for (var sIdx = 0; sIdx < catStates.length; sIdx++) {
      var candState = catStates[sIdx];
      if (!targetCatState || candState !== targetCatState) {
        var wrongRowIdx = candState.idToRowIdx[pLower];
        if (wrongRowIdx !== undefined) {
          candState.rowsToDelete.push(wrongRowIdx + 1);
          delete candState.idToRowIdx[pLower];
          pushedDownCount++;
        }
      }
    }

    if (targetCatState) {
      var tInfo = targetCatState.info;
      var matchIdx = targetCatState.idToRowIdx[pLower];
      if (matchIdx !== undefined) {
        if (_productRowDiffers(tInfo.values[matchIdx], tInfo.cols, item)) {
          tInfo.values[matchIdx] = _buildMappedRow(tInfo, _productFieldsForWrite(item), tInfo.values[matchIdx]);
          targetCatState.dirtyRowNums.push(matchIdx + 1);
          pushedDownCount++;
        }
      } else {
        targetCatState.appendRows.push(_buildMappedRow(tInfo, _productFieldsForWrite(item), null));
        pushedDownCount++;
      }
    }
  }

  // Flush batched writes ONLY for sheets with actual changes
  if (allDirtyRowNums.length > 0) {
    _writeContiguousDirtyRows(allProdSh, allInfo.values, allDirtyRowNums, allInfo.writeWidth);
  }
  if (allAppendRows.length > 0) {
    _batchAppendRows(allProdSh, [allInfo.cols.id, allInfo.cols.name], allInfo, allAppendRows);
  }

  for (var fIdx = 0; fIdx < catStates.length; fIdx++) {
    var st = catStates[fIdx];
    if (st.dirtyRowNums.length > 0) {
      _writeContiguousDirtyRows(st.sheet, st.info.values, st.dirtyRowNums, st.info.writeWidth);
    }
    if (st.rowsToDelete.length > 0) {
      var delUnique = {};
      var delSorted = [];
      for (var d0 = 0; d0 < st.rowsToDelete.length; d0++) {
        var rDel = st.rowsToDelete[d0];
        if (rDel >= 2 && !delUnique[rDel]) {
          delUnique[rDel] = true;
          delSorted.push(rDel);
        }
      }
      delSorted.sort(function(a, b) { return b - a; });
      for (var di = 0; di < delSorted.length; di++) {
        st.sheet.deleteRow(delSorted[di]);
        st.info.values.splice(delSorted[di] - 1, 1);
      }
    }
    if (st.appendRows.length > 0) {
      _batchAppendRows(st.sheet, [st.info.cols.id, st.info.cols.name], st.info, st.appendRows);
    }
  }

  return {
    allProdSh: allProdSh,
    allInfo: allInfo,
    archivedList: archivedList,
    snapState: snapState,
    trackerCollector: trackerCollector,
    pulledUpCount: pulledUpCount,
    pushedDownCount: pushedDownCount,
    newFromCatCount: newFromCatCount,
    priceEditsCount: priceEditsCount,
    conflictsCount: conflictsCount,
    pulledUpIds: pulledUpIds
  };
}

function _detectDirectSheetEditsAndRecord(ss) {
  var rec = _reconcileAllProductAndCategoryTabs(ss);
  var currentProducts = _readProductsFromInfo(rec.allInfo, rec.allProdSh.getName());
  var recordedTotal = rec.priceEditsCount;
  var trackerCollector = rec.trackerCollector;

  if (rec.snapState.count === 0) {
    _flushPriceTrackerFieldEntries(ss, trackerCollector);
    _syncAllPriceSnapshotRows(ss, currentProducts, rec.snapState);
    return {
      recordedTotal: recordedTotal,
      parts: currentProducts,
      archivedParts: rec.archivedList
    };
  }

  for (var i = 0; i < currentProducts.length; i++) {
    var cur = currentProducts[i];
    if (!cur.id) continue;
    var curKey = cur.id.toLowerCase();
    if (rec.pulledUpIds && rec.pulledUpIds[curKey]) {
      continue;
    }
    var prev = rec.snapState.map[curKey];
    if (prev && !_snapshotEqualsProduct(prev, cur)) {
      recordedTotal += _appendPriceTrackerEntries(ss, prev, cur, "Direct Google Sheet Edit", trackerCollector);
    }
  }

  _flushPriceTrackerFieldEntries(ss, trackerCollector);
  // Persist normalized per-ID snapshot rows in PRICE SNAPSHOTS (reusing already-loaded snapState)
  _syncAllPriceSnapshotRows(ss, currentProducts, rec.snapState);

  return {
    recordedTotal: recordedTotal,
    parts: currentProducts,
    archivedParts: rec.archivedList
  };
}

// Installable trigger for manual edits inside Google Sheets
function onSheetEditTrigger(e) {
  var lock = LockService.getScriptLock();
  var hasLock = false;
  var ss = null;
  try {
    hasLock = lock.tryLock(5000);
    if (!hasLock) {
      Logger.log("onSheetEditTrigger skipped: DATABASE_BUSY");
      return;
    }
    if (!e || !e.range) return;
    var sh = e.range.getSheet();
    var sName = sh.getName().trim().toLowerCase();
    // Run on ALL PRODUCT or any non-system category sheet
    if (SYSTEM_TABS[sName] && sName !== "all product" && sName !== "all products") return;
    ss = e.source || _getSpreadsheet();
    _detectDirectSheetEditsAndRecord(ss);
    SpreadsheetApp.flush();
  } catch (err) {
    var errMsg = err && err.message ? err.message : String(err);
    Logger.log("onSheetEditTrigger error: " + errMsg);
    try {
      var targetSs = ss || _getSpreadsheet();
      _appendSyncLog(targetSs, "trigger", "onSheetEditTrigger", "ERROR", "Trigger failed: " + errMsg, 0, errMsg);
    } catch (logErr) {
      Logger.log("Failed writing onSheetEditTrigger error to SYNC LOG: " + (logErr && logErr.message ? logErr.message : String(logErr)));
    }
  } finally {
    if (hasLock) {
      try { lock.releaseLock(); } catch (le) {}
    }
  }
}

function _readQuizHistory(ss) {
  var sh = _ensureSheet(ss, ["QUIZ HISTORY", "Quiz History"], QUIZ_HISTORY_HEADERS);
  var info = _validateAndMapHeaders(sh, QUIZ_HISTORY_HEADER_SCHEMA, QUIZ_HISTORY_HEADERS);
  var cols = info.cols;
  var out = [];
  for (var i = info.values.length - 1; i >= 1; i--) {
    var row = info.values[i];
    if (!String(row[cols.id] || "").trim()) continue;
    out.push({
      id: String(row[cols.id]),
      timestamp: String(row[cols.timestamp]),
      mode: String(row[cols.mode]),
      categories: String(row[cols.categories]),
      questionCount: _toNumber(row[cols.questionCount], 0),
      score: _toNumber(row[cols.score], 0),
      total: _toNumber(row[cols.total], 0),
      accuracy: _toNumber(row[cols.accuracy], 0),
      maxStreak: _toNumber(row[cols.maxStreak], 0),
      durationSec: _toNumber(row[cols.durationSec], 0),
      summary: String(row[cols.summary] || "")
    });
  }
  return out;
}

function _readQuizProgress(ss) {
  var sh = _ensureSheet(ss, ["QUIZ PROGRESS", "Quiz Progress"], QUIZ_PROGRESS_HEADERS);
  var info = _validateAndMapHeaders(sh, QUIZ_PROGRESS_HEADER_SCHEMA, QUIZ_PROGRESS_HEADERS);
  if (info.values.length < 2) return null;
  var row = info.values[info.values.length - 1];
  var cols = info.cols;
  if (!String(row[cols.id] || "").trim()) return null;
  return {
    id: String(row[cols.id]),
    timestamp: String(row[cols.timestamp]),
    mode: String(row[cols.mode]),
    categories: String(row[cols.categories]),
    totalQuestions: _toNumber(row[cols.totalQuestions], 0),
    currentIndex: _toNumber(row[cols.currentIndex], 0),
    score: _toNumber(row[cols.score], 0),
    streak: _toNumber(row[cols.streak], 0),
    snapshotsJson: String(row[cols.snapshotsJson] || "[]"),
    stateJson: String(row[cols.stateJson] || "{}")
  };
}

function _readSyncLogs(ss) {
  var sh = _ensureSheet(ss, ["SYNC LOG", "Sync Log"], SYNC_LOG_HEADERS);
  var info = _validateAndMapHeaders(sh, SYNC_LOG_HEADER_SCHEMA, SYNC_LOG_HEADERS);
  var cols = info.cols;
  var out = [];
  var startIdx = Math.max(1, info.values.length - 50);
  for (var i = info.values.length - 1; i >= startIdx; i--) {
    var row = info.values[i];
    if (!String(row[cols.timestamp] || "").trim()) continue;
    out.push({
      timestamp: String(row[cols.timestamp]),
      source: String(row[cols.source]),
      action: String(row[cols.action]),
      status: String(row[cols.status]),
      summary: String(row[cols.summary]),
      conflictsCount: _toNumber(row[cols.conflicts], 0),
      details: String(row[cols.details] || "")
    });
  }
  return out;
}

function _assembleFullPayload(ss, preloadedParts, preloadedArchivedParts) {
  var parts = preloadedParts;
  if (!parts) {
    var allProdSheet = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
    parts = _readProductsFromSheet(allProdSheet);
  }
  var archivedParts = preloadedArchivedParts || _readArchivedFromSheet(ss);
  var companies = _readCompaniesFromSheet(ss);
  var priceChanges = _readPriceTrackerFromSheet(ss);
  var photos = _readPhotosFromSheet(ss);
  var compat = _readCompatFromSheet(ss);
  var settings = _readSettingsMap(ss);
  var quizHistory = _readQuizHistory(ss);
  var quizProgress = _readQuizProgress(ss);
  var syncLogs = _readSyncLogs(ss);

  return {
    spreadsheetId: ss.getId(),
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    parts: parts,
    archivedParts: archivedParts,
    companies: companies,
    priceChanges: priceChanges,
    photos: photos,
    compat: compat,
    settings: settings,
    quizHistory: quizHistory,
    quizProgress: quizProgress,
    syncLogs: syncLogs,
    partsCount: parts.length,
    archivedCount: archivedParts.length,
    companiesCount: companies.length,
    priceChangesCount: priceChanges.length,
    photosCount: photos.length,
    compatCount: compat.length
  };
}

function _parsePayload(e) {
  var payload = {};
  if (e && e.postData && e.postData.contents) {
    try {
      payload = JSON.parse(e.postData.contents);
    } catch (err) {
      throw _makeError("INVALID_JSON", "Invalid JSON request body: " + (err && err.message ? err.message : String(err)));
    }
  } else if (e && e.parameter) {
    payload = e.parameter;
  }
  return payload || {};
}

function doGet(e) {
  return _handleRequest(e, "GET");
}

function doPost(e) {
  return _handleRequest(e, "POST");
}

function _handleRequest(e, method) {
  var payload;
  try {
    payload = _parsePayload(e);
  } catch (parseErr) {
    return _jsonResponse(false, parseErr && parseErr.message ? parseErr.message : String(parseErr), null, parseErr.errorCode || "INVALID_JSON");
  }

  var action = String(payload.action || (e && e.parameter && e.parameter.action) || "ping").trim().toLowerCase();

  var authCheck = _verifyAuth(payload, e);
  if (!authCheck.ok) {
    return _jsonResponse(false, authCheck.message, null, authCheck.errorCode || "UNAUTHORIZED");
  }

  // Idempotency guard for repeated POST writes
  var reqId = String(payload.requestId || "").trim();
  if (reqId && method === "POST") {
    try {
      var cache = CacheService.getScriptCache();
      var cached = cache.get("req_" + reqId);
      if (cached) {
        return ContentService.createTextOutput(cached).setMimeType(ContentService.MimeType.JSON);
      }
    } catch (ce) {
      Logger.log("Idempotency cache lookup failed: " + (ce && ce.message ? ce.message : String(ce)));
    }
  }

  var lock = LockService.getScriptLock();
  var hasLock = false;
  try {
    try {
      hasLock = lock.tryLock(15000);
    } catch (le) {
      return _jsonResponse(
        false,
        "Database lock acquisition failed: " + (le && le.message ? le.message : String(le)),
        null,
        "DATABASE_BUSY"
      );
    }
    if (!hasLock) {
      return _jsonResponse(
        false,
        "Spreadsheet database is currently busy with another operation. Please retry shortly.",
        null,
        "DATABASE_BUSY"
      );
    }

    var ss = _getSpreadsheet();

    // 1. Health / Connection checks
    if (action === "ping" || action === "test_connection") {
      var allProdCheck = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      _validateAndMapHeaders(allProdCheck, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var sheetNames = ss.getSheets().map(function(s) { return s.getName(); });
      return _jsonResponse(true, 'Connected to "' + ss.getName() + '"', {
        spreadsheetId: ss.getId(),
        spreadsheetName: ss.getName(),
        spreadsheetUrl: ss.getUrl(),
        sheetsFound: sheetNames,
        authConfigured: true
      });
    }

    // 2. Full / Domain Reads
    if (action === "get_all_data" || action === "read_complete_suite" || action === "sync_data") {
      var preParts = null;
      var preArchived = null;
      if (action === "sync_data") {
        var editSync = _detectDirectSheetEditsAndRecord(ss);
        preParts = editSync.parts;
        preArchived = editSync.archivedParts;
        _appendSyncLog(ss, "app", "sync_data", "OK", "Two-way sync refreshed (" + editSync.recordedTotal + " direct sheet edits tracked)", 0, "");
        SpreadsheetApp.flush();
      }
      var full = _assembleFullPayload(ss, preParts, preArchived);
      return _jsonResponse(true, "Loaded complete spreadsheet state.", full);
    }

    if (action === "get_products") {
      var shP = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      return _jsonResponse(true, "Loaded products.", { parts: _readProductsFromSheet(shP), archivedParts: _readArchivedFromSheet(ss) });
    }
    if (action === "get_companies") {
      return _jsonResponse(true, "Loaded companies.", { companies: _readCompaniesFromSheet(ss) });
    }
    if (action === "get_price_history") {
      return _jsonResponse(true, "Loaded price tracker.", { priceChanges: _readPriceTrackerFromSheet(ss) });
    }
    if (action === "get_photos") {
      return _jsonResponse(true, "Loaded photos.", { photos: _readPhotosFromSheet(ss) });
    }
    if (action === "get_compat") {
      return _jsonResponse(true, "Loaded compatibility records.", { compat: _readCompatFromSheet(ss) });
    }
    if (action === "get_quiz_history") {
      return _jsonResponse(true, "Loaded quiz history.", { quizHistory: _readQuizHistory(ss) });
    }
    if (action === "get_quiz_progress") {
      return _jsonResponse(true, "Loaded quiz progress.", { quizProgress: _readQuizProgress(ss) });
    }
    if (action === "get_settings") {
      return _jsonResponse(true, "Loaded settings.", { settings: _readSettingsMap(ss) });
    }
    if (action === "get_sync_status") {
      return _jsonResponse(true, "Loaded sync status.", {
        spreadsheetId: ss.getId(),
        spreadsheetName: ss.getName(),
        syncLogs: _readSyncLogs(ss)
      });
    }

    // 3. Settings Updates
    if (action === "update_settings") {
      var updates = payload.settings || payload;
      var allowedKeys = ["yuan_rate", "air_cargo_rate", "sea_cargo_rate", "expense_rate", "sync_interval_sec"];
      for (var ak = 0; ak < allowedKeys.length; ak++) {
        var key = allowedKeys[ak];
        if (updates[key] !== undefined) {
          _writeSettingKey(ss, key, updates[key], "app");
        }
      }
      SpreadsheetApp.flush();
      var resOut = _jsonResponse(true, "Settings saved to Google Sheet.", { settings: _readSettingsMap(ss) });
      _cacheReq(reqId, resOut);
      return resOut;
    }

    // 4. Add Product (Composite Key: Name + Company + Shipment -> update if match, new row if different)
    if (action === "add_product") {
      var shAdd = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      var infoAdd = _validateAndMapHeaders(shAdd, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var aCols = infoAdd.cols;
      var rawRow = payload.row || [];
      var rawShipping = payload.shipping !== undefined ? payload.shipping : (payload.shippingMethod !== undefined ? payload.shippingMethod : rawRow[8]);
      var rawOrigin = payload.origin !== undefined ? payload.origin : rawRow[9];
      var rawDate = payload.date !== undefined ? payload.date : (payload.purchaseDate !== undefined ? payload.purchaseDate : rawRow[10]);

      var pObj = {
        id: String(payload.id || payload.productId || rawRow[0] || "").trim(),
        name: String(payload.name || payload.productName || rawRow[1] || "").trim(),
        cat: String(payload.cat || payload.category || rawRow[2] || "General Spare Parts").trim(),
        d: _toNumber(payload.d !== undefined ? payload.d : rawRow[3], 0),
        yuan: _toNumber(payload.yuan !== undefined ? payload.yuan : rawRow[4], 0),
        usd: _toNumber(payload.usd !== undefined ? payload.usd : rawRow[5], 0),
        salesPrice: _toNumber(payload.salesPrice !== undefined ? payload.salesPrice : rawRow[6], 0),
        company: String(payload.company || payload.companyName || rawRow[7] || "").trim(),
        shippingMethod: _toAppShippingMethod(rawShipping),
        shippingLabel: _formatShipLabel(rawShipping),
        origin: _formatOriginLabel(rawOrigin),
        date: rawDate !== undefined && String(rawDate || "").trim() !== "" ? _isoDate(rawDate) : _isoDate(new Date())
      };
      if (!pObj.name) return _jsonResponse(false, "Product Name is required.", null, "VALIDATION_ERROR");

      var keyProd = _normKey(pObj.name);
      var keyComp = _normKey(pObj.company);
      var keyShip = _normShip(pObj.shippingLabel);

      var matchRowIdx = -1;
      for (var r = 1; r < infoAdd.values.length; r++) {
        var rv = infoAdd.values[r];
        if (
          _normKey(rv[aCols.name]) === keyProd &&
          _normKey(rv[aCols.company]) === keyComp &&
          _normShip(rv[aCols.shippingMethod]) === keyShip
        ) {
          matchRowIdx = r + 1;
          break;
        }
      }

      if (matchRowIdx !== -1) {
        var existingRow = infoAdd.values[matchRowIdx - 1];
        var existingId = String(existingRow[aCols.id] || "").trim();
        if (!existingId) {
          existingId = _generateUniqueProductId(ss, pObj.id);
        }
        var existingDate = existingRow[aCols.date] ? _isoDate(existingRow[aCols.date]) : pObj.date;
        var oldSnap = {
          name: String(existingRow[aCols.name] || ""),
          cat: String(existingRow[aCols.cat] || ""),
          company: String(existingRow[aCols.company] || ""),
          d: _toNumber(existingRow[aCols.d], 0),
          yuan: _toNumber(existingRow[aCols.yuan], 0),
          usd: _toNumber(existingRow[aCols.usd], 0),
          salesPrice: _toNumber(existingRow[aCols.salesPrice], 0)
        };
        // Preserve immutable existing Product ID and original Date Added
        pObj.id = existingId;
        pObj.date = existingDate;

        _writeMappedRow(shAdd, matchRowIdx, infoAdd, _productFieldsForWrite(pObj), existingRow);
        _appendPriceTrackerEntries(ss, oldSnap, pObj, "Updated via Add/Match");
        _syncCategoryTabsForProduct(ss, pObj, oldSnap.cat, false);
        _upsertPriceSnapshotRow(ss, pObj);
        SpreadsheetApp.flush();

        var resMatch = _jsonResponse(true, 'Updated existing product "' + pObj.name + '" [' + pObj.id + '].', { action: "updated", product: pObj });
        _cacheReq(reqId, resMatch);
        return resMatch;
      }

      pObj.id = _generateUniqueProductId(ss, pObj.id);
      _appendMappedRow(shAdd, [aCols.id, aCols.name], infoAdd, _productFieldsForWrite(pObj));

      var ptNew = _ensureSheet(ss, ["Price Tracker", "PRICE TRACKER", "Tracker"], PRICE_TRACKER_HEADERS);
      var ptInfoAdd = _validateAndMapHeaders(ptNew, PRICE_TRACKER_HEADER_SCHEMA, PRICE_TRACKER_HEADERS);
      _appendMappedRow(ptNew, [ptInfoAdd.cols.date, ptInfoAdd.cols.name], ptInfoAdd, {
        date: Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "UTC", "yyyy-MM-dd HH:mm"),
        name: _sanitizeCell(pObj.name),
        cat: _sanitizeCell(pObj.cat),
        movementType: "New Product [Price D (AED)]",
        oldPrice: 0,
        newPrice: pObj.d,
        delta: pObj.d,
        percentage: 100,
        note: _sanitizeCell("Added [" + pObj.id + "]" + (pObj.company ? " | " + pObj.company : ""))
      });
      _syncCategoryTabsForProduct(ss, pObj, null, false);
      _upsertPriceSnapshotRow(ss, pObj);
      SpreadsheetApp.flush();

      var resAdded = _jsonResponse(true, 'Added new product "' + pObj.name + '" [' + pObj.id + '].', { action: "inserted", product: pObj });
      _cacheReq(reqId, resAdded);
      return resAdded;
    }

    // 5. Update Product (Matched strictly by immutable Product ID; preserves ID & prevents (Name+Company+Shipment) collisions)
    if (action === "update_product") {
      var shUpd = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      var infoUpd = _validateAndMapHeaders(shUpd, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var uCols = infoUpd.cols;
      var uShipRaw = payload.shipping !== undefined ? payload.shipping : payload.shippingMethod;
      var uObj = {
        id: String(payload.id || payload.productId || "").trim(),
        name: String(payload.name || payload.productName || "").trim(),
        cat: String(payload.cat || payload.category || "General Spare Parts").trim(),
        d: _toNumber(payload.d, 0),
        yuan: _toNumber(payload.yuan, 0),
        usd: _toNumber(payload.usd, 0),
        salesPrice: _toNumber(payload.salesPrice, 0),
        company: String(payload.company || payload.companyName || "").trim(),
        shippingMethod: _toAppShippingMethod(uShipRaw),
        shippingLabel: _formatShipLabel(uShipRaw),
        origin: _formatOriginLabel(payload.origin),
        date: payload.date ? _isoDate(payload.date) : ""
      };
      if (!uObj.id) return _jsonResponse(false, "Product ID is required for update.", null, "VALIDATION_ERROR");
      if (!uObj.name) return _jsonResponse(false, "Product Name is required.", null, "VALIDATION_ERROR");

      var targetRow = -1;
      for (var r = 1; r < infoUpd.values.length; r++) {
        var rId = String(infoUpd.values[r][uCols.id] || "").trim().toLowerCase();
        if (rId === uObj.id.toLowerCase()) {
          targetRow = r + 1;
          break;
        }
      }
      if (targetRow === -1) {
        return _jsonResponse(false, 'Product ID "' + uObj.id + '" not found in ALL PRODUCT.', null, "NOT_FOUND");
      }

      // Duplicate collision guard across other rows
      var kP = _normKey(uObj.name);
      var kC = _normKey(uObj.company);
      var kS = _normShip(uObj.shippingLabel);
      for (var cIdx = 1; cIdx < infoUpd.values.length; cIdx++) {
        if (cIdx + 1 === targetRow) continue;
        var cr = infoUpd.values[cIdx];
        if (_normKey(cr[uCols.name]) === kP && _normKey(cr[uCols.company]) === kC && _normShip(cr[uCols.shippingMethod]) === kS) {
          return _jsonResponse(false, "Duplicate product exists for same Name, Company, and Shipment.", null, "DUPLICATE_PRODUCT");
        }
      }

      var prevRow = infoUpd.values[targetRow - 1];
      var exactExistingId = String(prevRow[uCols.id] || "").trim();
      uObj.id = exactExistingId || uObj.id; // Preserve exact case-sensitive Product ID
      var prevSnap = {
        name: String(prevRow[uCols.name] || ""),
        cat: String(prevRow[uCols.cat] || ""),
        company: String(prevRow[uCols.company] || ""),
        d: _toNumber(prevRow[uCols.d], 0),
        yuan: _toNumber(prevRow[uCols.yuan], 0),
        usd: _toNumber(prevRow[uCols.usd], 0),
        salesPrice: _toNumber(prevRow[uCols.salesPrice], 0)
      };
      uObj.date = prevRow[uCols.date] ? _isoDate(prevRow[uCols.date]) : uObj.date;

      _writeMappedRow(shUpd, targetRow, infoUpd, _productFieldsForWrite(uObj), prevRow);
      _appendPriceTrackerEntries(ss, prevSnap, uObj, "Edited in App");
      _syncCategoryTabsForProduct(ss, uObj, prevSnap.cat, false);
      _upsertPriceSnapshotRow(ss, uObj);
      SpreadsheetApp.flush();

      var resUpd = _jsonResponse(true, 'Updated "' + uObj.name + '" [' + uObj.id + '].', { product: uObj });
      _cacheReq(reqId, resUpd);
      return resUpd;
    }

    // 5b. Bulk Update Products (Batched single-pass update by immutable Product ID)
    if (action === "bulk_update_products") {
      var rawItems = Array.isArray(payload.products) ? payload.products : (Array.isArray(payload.items) ? payload.items : []);
      if (rawItems.length === 0) {
        return _jsonResponse(false, "No products provided for bulk update.", null, "VALIDATION_ERROR");
      }

      var shBulk = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      var infoBulk = _validateAndMapHeaders(shBulk, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var bCols = infoBulk.cols;

      var idToRowIdx = {};
      for (var br = 1; br < infoBulk.values.length; br++) {
        var bRowId = String(infoBulk.values[br][bCols.id] || "").trim().toLowerCase();
        if (bRowId) idToRowIdx[bRowId] = br;
      }

      var bulkDirtyRows = [];
      var bulkTrackerEntries = [];
      var updatedProducts = [];
      var changedCatTargets = {};

      for (var bi = 0; bi < rawItems.length; bi++) {
        var it = rawItems[bi];
        if (!it) continue;
        var bId = String(it.id || it.productId || it.sku || "").trim();
        var bName = String(it.name || it.productName || "").trim();
        if (!bId || !bName) continue;
        var rowIdx = idToRowIdx[bId.toLowerCase()];
        if (rowIdx === undefined) continue;

        var bRow = infoBulk.values[rowIdx];
        var bShipRaw = it.shipping !== undefined ? it.shipping : it.shippingMethod;
        var exactId = String(bRow[bCols.id] || bId).trim();
        var bObj = {
          id: exactId,
          name: bName,
          cat: String(it.cat || it.category || bRow[bCols.cat] || "General Spare Parts").trim(),
          d: _toNumber(it.d, _toNumber(bRow[bCols.d], 0)),
          yuan: _toNumber(it.yuan, _toNumber(bRow[bCols.yuan], 0)),
          usd: _toNumber(it.usd, _toNumber(bRow[bCols.usd], 0)),
          salesPrice: _toNumber(it.salesPrice, _toNumber(bRow[bCols.salesPrice], 0)),
          company: String(it.company !== undefined ? it.company : (it.companyName !== undefined ? it.companyName : bRow[bCols.company] || "")).trim(),
          shippingMethod: _toAppShippingMethod(bShipRaw !== undefined ? bShipRaw : bRow[bCols.shippingMethod]),
          shippingLabel: _formatShipLabel(bShipRaw !== undefined ? bShipRaw : bRow[bCols.shippingMethod]),
          origin: _formatOriginLabel(it.origin !== undefined ? it.origin : bRow[bCols.origin]),
          date: bRow[bCols.date] ? _isoDate(bRow[bCols.date]) : _isoDate(it.date)
        };

        var bPrevSnap = {
          name: String(bRow[bCols.name] || ""),
          cat: String(bRow[bCols.cat] || ""),
          company: String(bRow[bCols.company] || ""),
          d: _toNumber(bRow[bCols.d], 0),
          yuan: _toNumber(bRow[bCols.yuan], 0),
          usd: _toNumber(bRow[bCols.usd], 0),
          salesPrice: _toNumber(bRow[bCols.salesPrice], 0)
        };

        var mappedRow = _buildMappedRow(infoBulk, _productFieldsForWrite(bObj), bRow);
        infoBulk.values[rowIdx] = mappedRow;
        bulkDirtyRows.push(rowIdx + 1);
        updatedProducts.push({ prevCat: bPrevSnap.cat, product: bObj });

        _appendPriceTrackerEntries(ss, bPrevSnap, bObj, "Bulk Edited in App", bulkTrackerEntries);

        if (bPrevSnap.cat) changedCatTargets[bPrevSnap.cat.toLowerCase()] = true;
        if (bObj.cat) changedCatTargets[bObj.cat.toLowerCase()] = true;
      }

      if (bulkDirtyRows.length > 0) {
        _writeContiguousDirtyRows(shBulk, infoBulk.values, bulkDirtyRows, infoBulk.writeWidth);
      }
      if (bulkTrackerEntries.length > 0) {
        _flushPriceTrackerFieldEntries(ss, bulkTrackerEntries);
      }

      // Propagate updates to matching existing category sheets in batch
      var knownCatsBulk = {};
      var allActiveAfterBulk = _readProductsFromInfo(infoBulk, shBulk.getName());
      for (var apb = 0; apb < allActiveAfterBulk.length; apb++) {
        if (allActiveAfterBulk[apb].cat) knownCatsBulk[allActiveAfterBulk[apb].cat.toLowerCase()] = true;
      }
      var catStatesBulk = _listProductCategoryStates(ss, knownCatsBulk);
      if (catStatesBulk.length > 0 && updatedProducts.length > 0) {
        for (var cbs = 0; cbs < catStatesBulk.length; cbs++) {
          var csb = catStatesBulk[cbs];
          for (var cri = 1; cri < csb.info.values.length; cri++) {
            var cidVal = String(csb.info.values[cri][csb.info.cols.id] || "").trim().toLowerCase();
            if (cidVal) csb.idToRowIdx[cidVal] = cri;
          }
        }
        for (var ui = 0; ui < updatedProducts.length; ui++) {
          var uEntry = updatedProducts[ui];
          var uProd = uEntry.product;
          var targetCatSt = _findMatchingCatState(catStatesBulk, uProd.cat);
          for (var cbi = 0; cbi < catStatesBulk.length; cbi++) {
            var stC = catStatesBulk[cbi];
            var foundIdx = stC.idToRowIdx[uProd.id.toLowerCase()];
            if (stC === targetCatSt) {
              if (foundIdx !== undefined && foundIdx >= 1) {
                stC.info.values[foundIdx] = _buildMappedRow(stC.info, _productFieldsForWrite(uProd), stC.info.values[foundIdx]);
                stC.dirtyRowNums.push(foundIdx + 1);
              } else if (foundIdx === undefined) {
                stC.idToRowIdx[uProd.id.toLowerCase()] = -1;
                stC.appendRows.push(_buildMappedRow(stC.info, _productFieldsForWrite(uProd), null));
              }
            } else if (foundIdx !== undefined && foundIdx >= 1) {
              stC.rowsToDelete.push(foundIdx + 1);
              delete stC.idToRowIdx[uProd.id.toLowerCase()];
            }
          }
        }
        for (var cf = 0; cf < catStatesBulk.length; cf++) {
          var stFlushB = catStatesBulk[cf];
          if (stFlushB.rowsToDelete.length > 0) {
            stFlushB.rowsToDelete.sort(function(a, b) { return b - a; });
            for (var dr = 0; dr < stFlushB.rowsToDelete.length; dr++) {
              stFlushB.sheet.deleteRow(stFlushB.rowsToDelete[dr]);
            }
            stFlushB.info = _validateAndMapHeaders(stFlushB.sheet, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
          }
          if (stFlushB.dirtyRowNums.length > 0 && stFlushB.rowsToDelete.length === 0) {
            _writeContiguousDirtyRows(stFlushB.sheet, stFlushB.info.values, stFlushB.dirtyRowNums, stFlushB.info.writeWidth);
          } else if (stFlushB.rowsToDelete.length > 0) {
            var shiftedMap = {};
            for (var sr = 1; sr < stFlushB.info.values.length; sr++) {
              var sId = String(stFlushB.info.values[sr][stFlushB.info.cols.id] || "").trim().toLowerCase();
              if (sId) shiftedMap[sId] = sr;
            }
            var shiftedDirty = [];
            for (var ui2 = 0; ui2 < updatedProducts.length; ui2++) {
              var up2 = updatedProducts[ui2].product;
              if (_findMatchingCatState([stFlushB], up2.cat)) {
                var reIdx = shiftedMap[up2.id.toLowerCase()];
                if (reIdx !== undefined && reIdx >= 1) {
                  stFlushB.info.values[reIdx] = _buildMappedRow(stFlushB.info, _productFieldsForWrite(up2), stFlushB.info.values[reIdx]);
                  shiftedDirty.push(reIdx + 1);
                }
              }
            }
            if (shiftedDirty.length > 0) {
              _writeContiguousDirtyRows(stFlushB.sheet, stFlushB.info.values, shiftedDirty, stFlushB.info.writeWidth);
            }
          }
          if (stFlushB.appendRows.length > 0) {
            _batchAppendRows(stFlushB.sheet, [stFlushB.info.cols.id, stFlushB.info.cols.name], stFlushB.info, stFlushB.appendRows);
          }
        }
      }

      _syncAllPriceSnapshotRows(ss, allActiveAfterBulk);
      SpreadsheetApp.flush();

      var resBulk = _jsonResponse(true, "Bulk updated " + updatedProducts.length + " product(s).", {
        updatedCount: updatedProducts.length
      });
      _cacheReq(reqId, resBulk);
      return resBulk;
    }

    // 6. Archive Product (Batched append + single-pass sheet cleanup; preserves exact ID)
    if (action === "delete_product" || action === "archive_product" || action === "bulk_delete_products") {
      var shSrc = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      var shArc = _ensureSheet(ss, ["ARCHIVED PRODUCTS", "Archived Products"], ARCHIVED_HEADERS, "#1e1b4b", "#f43f5e");
      var infoSrc = _validateAndMapHeaders(shSrc, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var infoArc = _validateAndMapHeaders(shArc, ARCHIVED_HEADER_SCHEMA, ARCHIVED_HEADERS);
      var sCols = infoSrc.cols;

      var idSet = {};
      var requestedCount = 0;
      if (payload.id) { idSet[String(payload.id).trim().toLowerCase()] = true; requestedCount++; }
      if (payload.sku) { idSet[String(payload.sku).trim().toLowerCase()] = true; requestedCount++; }
      if (Array.isArray(payload.ids)) {
        for (var i = 0; i < payload.ids.length; i++) {
          var pid = String(payload.ids[i] || "").trim().toLowerCase();
          if (pid && !idSet[pid]) {
            idSet[pid] = true;
            requestedCount++;
          }
        }
      }
      if (requestedCount === 0) {
        return _jsonResponse(false, "Missing product ID(s) to archive.", null, "VALIDATION_ERROR");
      }

      var alreadyArchivedIds = {};
      for (var ar = 1; ar < infoArc.values.length; ar++) {
        var aid = String(infoArc.values[ar][infoArc.cols.id] || "").trim().toLowerCase();
        if (aid) alreadyArchivedIds[aid] = true;
      }

      var archiveDate = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || "UTC", "yyyy-MM-dd HH:mm");
      var arcRowsToAppend = [];
      var matchedIds = {};
      var srcRowsToDelete = [];

      for (var r = infoSrc.values.length - 1; r >= 1; r--) {
        var row = infoSrc.values[r];
        var rawRowId = String(row[sCols.id] || "").trim();
        var rowId = rawRowId.toLowerCase();
        if (rowId && idSet[rowId]) {
          matchedIds[rowId] = true;
          srcRowsToDelete.push(r + 1);
          if (!alreadyArchivedIds[rowId]) {
            alreadyArchivedIds[rowId] = true;
            arcRowsToAppend.push(_buildMappedRow(infoArc, {
              id: rawRowId,
              name: row[sCols.name],
              cat: row[sCols.cat],
              d: row[sCols.d],
              yuan: row[sCols.yuan],
              usd: row[sCols.usd],
              salesPrice: row[sCols.salesPrice],
              company: row[sCols.company],
              shippingMethod: _formatShipLabel(row[sCols.shippingMethod]),
              origin: _formatOriginLabel(row[sCols.origin]),
              date: row[sCols.date],
              archivedAt: archiveDate
            }, null));
          }
        }
      }
      if (srcRowsToDelete.length === 0) {
        return _jsonResponse(false, "Matching active product(s) not found in ALL PRODUCT.", null, "NOT_FOUND");
      }

      if (arcRowsToAppend.length > 0) {
        arcRowsToAppend.reverse();
        _batchAppendRows(shArc, [infoArc.cols.id, infoArc.cols.name], infoArc, arcRowsToAppend);
      }

      // Single-pass removal from matching category tabs & PRICE SNAPSHOTS
      var arcCatStates = _listProductCategoryStates(ss, {});
      for (var acs = 0; acs < arcCatStates.length; acs++) {
        var stA = arcCatStates[acs];
        for (var crA = stA.info.values.length - 1; crA >= 1; crA--) {
          var cIdA = String(stA.info.values[crA][stA.info.cols.id] || "").trim().toLowerCase();
          if (cIdA && matchedIds[cIdA]) {
            stA.sheet.deleteRow(crA + 1);
          }
        }
      }
      var snapA = _readPriceSnapshotsMap(ss);
      for (var srA = snapA.info.values.length - 1; srA >= 1; srA--) {
        var sIdA = String(snapA.info.values[srA][snapA.info.cols.id] || "").trim().toLowerCase();
        if (sIdA && matchedIds[sIdA]) {
          snapA.sheet.deleteRow(srA + 1);
        }
      }
      for (var dIdx = 0; dIdx < srcRowsToDelete.length; dIdx++) {
        shSrc.deleteRow(srcRowsToDelete[dIdx]);
      }

      SpreadsheetApp.flush();
      var resArc = _jsonResponse(true, "Archived " + srcRowsToDelete.length + " product(s) safely.", { archivedCount: srcRowsToDelete.length });
      _cacheReq(reqId, resArc);
      return resArc;
    }

    // 7. Restore Archived Product (Preserves exact existing ID and prevents duplicate active/archived IDs)
    if (action === "restore_product") {
      var shSrcR = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      var shArcR = _ensureSheet(ss, ["ARCHIVED PRODUCTS", "Archived Products"], ARCHIVED_HEADERS, "#1e1b4b", "#f43f5e");
      var infoSrcR = _validateAndMapHeaders(shSrcR, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var infoArcR = _validateAndMapHeaders(shArcR, ARCHIVED_HEADER_SCHEMA, ARCHIVED_HEADERS);

      var restoreId = String(payload.id || "").trim().toLowerCase();
      if (!restoreId) return _jsonResponse(false, "Missing product ID to restore.", null, "VALIDATION_ERROR");

      var foundIdx = -1;
      for (var r = infoArcR.values.length - 1; r >= 1; r--) {
        if (String(infoArcR.values[r][infoArcR.cols.id] || "").trim().toLowerCase() === restoreId) {
          foundIdx = r + 1;
          break;
        }
      }
      if (foundIdx === -1) return _jsonResponse(false, 'Archived product "' + payload.id + '" not found.', null, "NOT_FOUND");

      var rowToRestore = infoArcR.values[foundIdx - 1];
      var ac = infoArcR.cols;
      var exactOrigId = String(rowToRestore[ac.id] || "").trim();

      // Prevent duplicate ID between active and archived products
      for (var sr = 1; sr < infoSrcR.values.length; sr++) {
        var activeId = String(infoSrcR.values[sr][infoSrcR.cols.id] || "").trim().toLowerCase();
        if (exactOrigId && activeId === exactOrigId.toLowerCase()) {
          return _jsonResponse(false, 'Cannot restore: Product ID "' + exactOrigId + '" already exists in ALL PRODUCT.', null, "DUPLICATE_PRODUCT_ID");
        }
      }

      var restoredId = exactOrigId || _generateUniqueProductId(ss, "");
      var restoredObj = {
        id: restoredId,
        name: String(rowToRestore[ac.name] || "").trim(),
        cat: String(rowToRestore[ac.cat] || "").trim(),
        d: _toNumber(rowToRestore[ac.d], 0),
        yuan: _toNumber(rowToRestore[ac.yuan], 0),
        usd: _toNumber(rowToRestore[ac.usd], 0),
        salesPrice: _toNumber(rowToRestore[ac.salesPrice], 0),
        company: String(rowToRestore[ac.company] || "").trim(),
        shippingLabel: _formatShipLabel(rowToRestore[ac.shippingMethod]),
        origin: _formatOriginLabel(rowToRestore[ac.origin]),
        date: rowToRestore[ac.date] ? _isoDate(rowToRestore[ac.date]) : _isoDate(new Date())
      };

      _appendMappedRow(shSrcR, [infoSrcR.cols.id, infoSrcR.cols.name], infoSrcR, _productFieldsForWrite(restoredObj));
      shArcR.deleteRow(foundIdx);
      _syncCategoryTabsForProduct(ss, restoredObj, null, false);
      _upsertPriceSnapshotRow(ss, restoredObj);
      SpreadsheetApp.flush();

      var resRest = _jsonResponse(true, 'Restored "' + restoredObj.name + '" [' + restoredId + '] to ALL PRODUCT.', { id: restoredId });
      _cacheReq(reqId, resRest);
      return resRest;
    }

    // 8. Companies (add, update, archive)
    if (action === "add_company" || action === "update_company" || action === "archive_company" || action === "delete_company") {
      var shComp = _ensureSheet(ss, ["REGISTERED COMPANIES", "Companies", "Register Companies"], REGISTERED_COMPANIES_HEADERS);
      var infoComp = _validateAndMapHeaders(shComp, COMPANY_HEADER_SCHEMA, REGISTERED_COMPANIES_HEADERS);
      var oldCName = String(payload.oldName || payload.name || payload.companyName || "").trim();
      var cName = String(payload.name || payload.companyName || "").trim();
      if (!cName) return _jsonResponse(false, "Company name is required.", null, "VALIDATION_ERROR");

      var matchC = -1;
      for (var i = 1; i < infoComp.values.length; i++) {
        var existingN = _normKey(infoComp.values[i][infoComp.cols.name]);
        if (existingN === _normKey(oldCName) || existingN === _normKey(cName)) {
          matchC = i + 1;
          break;
        }
      }

      if (action === "archive_company" || action === "delete_company") {
        if (matchC === -1) {
          return _jsonResponse(false, 'Company "' + cName + '" not found to archive.', null, "NOT_FOUND");
        }
        _writeMappedRow(shComp, matchC, infoComp, { status: "archived" }, infoComp.values[matchC - 1]);
        SpreadsheetApp.flush();
        var resCArc = _jsonResponse(true, 'Archived company "' + cName + '".', { company: cName, status: "archived" });
        _cacheReq(reqId, resCArc);
        return resCArc;
      }

      var compFields = {
        name: _sanitizeCell(cName),
        phoneNo: _sanitizeCell(payload.phone || payload.phoneNo || "", true),
        whatsappNo: _sanitizeCell(payload.whatsapp || payload.whatsappNo || "", true),
        location: _sanitizeCell(payload.location || ""),
        category: _sanitizeCell(payload.category || "All LCD Screens"),
        contactPerson: _sanitizeCell(payload.contactPerson || ""),
        status: _sanitizeCell(payload.status || "active"),
        note: _sanitizeCell(payload.note || ""),
        createdAt: _isoDate(payload.createdAt)
      };
      if (matchC !== -1) {
        _writeMappedRow(shComp, matchC, infoComp, compFields, infoComp.values[matchC - 1]);
      } else {
        _appendMappedRow(shComp, [infoComp.cols.name], infoComp, compFields);
      }
      SpreadsheetApp.flush();
      var resCSave = _jsonResponse(true, 'Saved company "' + cName + '".', { company: cName });
      _cacheReq(reqId, resCSave);
      return resCSave;
    }

    // 9. Photos (add, update, delete)
    if (action === "add_photo" || action === "update_photo") {
      var shPh = _ensureSheet(ss, ["Photos", "Photo", "Sawiro"], PHOTOS_HEADERS, "#0b1324", "#34d399");
      var infoPh = _validateAndMapHeaders(shPh, PHOTOS_HEADER_SCHEMA, PHOTOS_HEADERS);
      var oldPh = String(payload.oldName || payload.name || "").trim();
      var phName = String(payload.name || payload.photoName || "").trim();
      if (!phName) return _jsonResponse(false, "Photo name is required.", null, "VALIDATION_ERROR");

      var phFields = {
        name: _sanitizeCell(phName),
        url: _sanitizeCell(payload.url || payload.link || ""),
        description: _sanitizeCell(payload.description || ""),
        brand: _sanitizeCell(payload.brand || ""),
        createdAt: _isoDate(payload.createdAt)
      };
      var phRowIdx = -1;
      for (var i = 1; i < infoPh.values.length; i++) {
        var n = _normKey(infoPh.values[i][infoPh.cols.name]);
        if (n === _normKey(oldPh) || n === _normKey(phName)) {
          phRowIdx = i + 1;
          break;
        }
      }
      if (phRowIdx !== -1) _writeMappedRow(shPh, phRowIdx, infoPh, phFields, infoPh.values[phRowIdx - 1]);
      else _appendMappedRow(shPh, [infoPh.cols.name], infoPh, phFields);
      SpreadsheetApp.flush();
      var resPh = _jsonResponse(true, 'Saved photo "' + phName + '".', { name: phName });
      _cacheReq(reqId, resPh);
      return resPh;
    }

    if (action === "delete_photo") {
      var shPhD = _ensureSheet(ss, ["Photos", "Photo", "Sawiro"], PHOTOS_HEADERS);
      var infoPhD = _validateAndMapHeaders(shPhD, PHOTOS_HEADER_SCHEMA, PHOTOS_HEADERS);
      var delPh = _normKey(payload.name || payload.photoName || "");
      if (!delPh) return _jsonResponse(false, "Photo name is required to delete.", null, "VALIDATION_ERROR");
      var deletedPh = 0;
      for (var r = infoPhD.values.length - 1; r >= 1; r--) {
        if (_normKey(infoPhD.values[r][infoPhD.cols.name]) === delPh) {
          shPhD.deleteRow(r + 1);
          deletedPh++;
        }
      }
      if (deletedPh === 0) return _jsonResponse(false, 'Photo "' + delPh + '" not found.', null, "NOT_FOUND");
      SpreadsheetApp.flush();
      var resPhDel = _jsonResponse(true, "Deleted photo reference.", { name: delPh });
      _cacheReq(reqId, resPhDel);
      return resPhDel;
    }

    // 10. Compatible LCDs (add, update, delete)
    if (action === "add_compat" || action === "update_compat") {
      var shCm = _ensureSheet(ss, ["Compatible LCDs", "Compatibility", "Fits"], COMPAT_HEADERS, "#0b1324", "#f59e0b");
      var infoCm = _validateAndMapHeaders(shCm, COMPAT_HEADER_SCHEMA, COMPAT_HEADERS);
      var oldLcd = String(payload.oldLcd || payload.lcd || "").trim();
      var lcd = String(payload.lcd || payload.mainModel || "").trim();
      if (!lcd) return _jsonResponse(false, "Main LCD model is required.", null, "VALIDATION_ERROR");
      var cmFields = { lcd: _sanitizeCell(lcd), fits: _sanitizeCell(payload.fits || ""), note: _sanitizeCell(payload.note || "") };
      var cmIdx = -1;
      for (var i = 1; i < infoCm.values.length; i++) {
        var n = _normKey(infoCm.values[i][infoCm.cols.lcd]);
        if (n === _normKey(oldLcd) || n === _normKey(lcd)) {
          cmIdx = i + 1;
          break;
        }
      }
      if (cmIdx !== -1) _writeMappedRow(shCm, cmIdx, infoCm, cmFields, infoCm.values[cmIdx - 1]);
      else _appendMappedRow(shCm, [infoCm.cols.lcd], infoCm, cmFields);
      SpreadsheetApp.flush();
      var resCm = _jsonResponse(true, 'Saved compatibility "' + lcd + '".', { lcd: lcd });
      _cacheReq(reqId, resCm);
      return resCm;
    }

    if (action === "delete_compat") {
      var shCmD = _ensureSheet(ss, ["Compatible LCDs", "Compatibility", "Fits"], COMPAT_HEADERS);
      var infoCmD = _validateAndMapHeaders(shCmD, COMPAT_HEADER_SCHEMA, COMPAT_HEADERS);
      var delLcd = _normKey(payload.lcd || payload.mainModel || "");
      if (!delLcd) return _jsonResponse(false, "Main LCD model is required to delete.", null, "VALIDATION_ERROR");
      var deletedCm = 0;
      for (var r = infoCmD.values.length - 1; r >= 1; r--) {
        if (_normKey(infoCmD.values[r][infoCmD.cols.lcd]) === delLcd) {
          shCmD.deleteRow(r + 1);
          deletedCm++;
        }
      }
      if (deletedCm === 0) return _jsonResponse(false, 'Compatibility record "' + delLcd + '" not found.', null, "NOT_FOUND");
      SpreadsheetApp.flush();
      var resCmDel = _jsonResponse(true, "Deleted compatibility record.", { lcd: delLcd });
      _cacheReq(reqId, resCmDel);
      return resCmDel;
    }

    // 11. Quiz History & Quiz Progress
    if (action === "save_quiz_result") {
      var shQH = _ensureSheet(ss, ["QUIZ HISTORY", "Quiz History"], QUIZ_HISTORY_HEADERS);
      var infoQH = _validateAndMapHeaders(shQH, QUIZ_HISTORY_HEADER_SCHEMA, QUIZ_HISTORY_HEADERS);
      var qhFields = {
        id: _sanitizeCell(payload.id || ("qz-" + Date.now())),
        timestamp: String(payload.timestamp || new Date().toISOString()),
        mode: _sanitizeCell(payload.mode || "mcq"),
        categories: _sanitizeCell(payload.categories || "All"),
        questionCount: _toNumber(payload.questionCount, 0),
        score: _toNumber(payload.score, 0),
        total: _toNumber(payload.total, 0),
        accuracy: _toNumber(payload.accuracy, 0),
        maxStreak: _toNumber(payload.maxStreak, 0),
        durationSec: _toNumber(payload.durationSec, 0),
        summary: _sanitizeCell(payload.summary || "")
      };
      _appendMappedRow(shQH, [infoQH.cols.id], infoQH, qhFields);
      SpreadsheetApp.flush();
      var resQH = _jsonResponse(true, "Saved quiz session to QUIZ HISTORY.", { id: qhFields.id });
      _cacheReq(reqId, resQH);
      return resQH;
    }

    if (action === "save_quiz_progress") {
      var shQP = _ensureSheet(ss, ["QUIZ PROGRESS", "Quiz Progress"], QUIZ_PROGRESS_HEADERS);
      var infoQP = _validateAndMapHeaders(shQP, QUIZ_PROGRESS_HEADER_SCHEMA, QUIZ_PROGRESS_HEADERS);
      var qpFields = {
        id: _sanitizeCell(payload.id || "active-session"),
        timestamp: String(payload.timestamp || new Date().toISOString()),
        mode: _sanitizeCell(payload.mode || "mcq"),
        categories: _sanitizeCell(payload.categories || "All"),
        totalQuestions: _toNumber(payload.totalQuestions, 0),
        currentIndex: _toNumber(payload.currentIndex, 0),
        score: _toNumber(payload.score, 0),
        streak: _toNumber(payload.streak, 0),
        snapshotsJson: String(payload.snapshotsJson || "[]"),
        stateJson: String(payload.stateJson || "{}")
      };
      var lastP = shQP.getLastRow();
      if (lastP >= 2) {
        shQP.getRange(2, 1, lastP - 1, infoQP.writeWidth).clearContent();
        _writeMappedRow(shQP, 2, infoQP, qpFields, null);
      } else {
        _appendMappedRow(shQP, [infoQP.cols.id], infoQP, qpFields);
      }
      SpreadsheetApp.flush();
      var resQP = _jsonResponse(true, "Saved quiz progress.", { id: qpFields.id });
      _cacheReq(reqId, resQP);
      return resQP;
    }

    if (action === "clear_quiz_progress") {
      var shQPC = _ensureSheet(ss, ["QUIZ PROGRESS", "Quiz Progress"], QUIZ_PROGRESS_HEADERS);
      var infoQPC = _validateAndMapHeaders(shQPC, QUIZ_PROGRESS_HEADER_SCHEMA, QUIZ_PROGRESS_HEADERS);
      var lastPC = shQPC.getLastRow();
      if (lastPC >= 2) {
        shQPC.getRange(2, 1, lastPC - 1, infoQPC.writeWidth).clearContent();
      }
      SpreadsheetApp.flush();
      var resQPC = _jsonResponse(true, "Cleared saved quiz progress.", { cleared: true });
      _cacheReq(reqId, resQPC);
      return resQPC;
    }

    // 11b. Non-destructive batch sync for registered companies
    if (action === "sync_all_companies") {
      var shCompAll = _ensureSheet(ss, ["REGISTERED COMPANIES", "Companies", "Register Companies"], REGISTERED_COMPANIES_HEADERS);
      var infoCompAll = _validateAndMapHeaders(shCompAll, COMPANY_HEADER_SCHEMA, REGISTERED_COMPANIES_HEADERS);
      var compMap = {};
      for (var ec = 1; ec < infoCompAll.values.length; ec++) {
        var cExisting = _normKey(infoCompAll.values[ec][infoCompAll.cols.name]);
        if (cExisting) compMap[cExisting] = ec + 1;
      }
      var inCompRows = payload.rows || payload.companies || [];
      var compWritten = 0;
      var compDirtyRows = [];
      var compAppendRows = [];
      for (var ci = 0; ci < inCompRows.length; ci++) {
        var itemC = inCompRows[ci];
        var compNameVal = Array.isArray(itemC) ? String(itemC[0] || "").trim() : String(itemC.name || "").trim();
        var cK = _normKey(compNameVal);
        if (!cK) continue;
        var fieldsC = Array.isArray(itemC)
          ? {
              name: _sanitizeCell(itemC[0] || ""),
              phoneNo: _sanitizeCell(itemC[1] || "", true),
              whatsappNo: _sanitizeCell(itemC[2] || "", true),
              location: _sanitizeCell(itemC[3] || ""),
              category: _sanitizeCell(itemC[4] || "All LCD Screens"),
              contactPerson: _sanitizeCell(itemC[5] || ""),
              status: _sanitizeCell(itemC[6] || "active"),
              note: _sanitizeCell(itemC[7] || ""),
              createdAt: _isoDate(itemC[8])
            }
          : {
              name: _sanitizeCell(itemC.name || ""),
              phoneNo: _sanitizeCell(itemC.phoneNo || itemC.phone || "", true),
              whatsappNo: _sanitizeCell(itemC.whatsappNo || itemC.whatsapp || "", true),
              location: _sanitizeCell(itemC.location || ""),
              category: _sanitizeCell(itemC.category || "All LCD Screens"),
              contactPerson: _sanitizeCell(itemC.contactPerson || ""),
              status: _sanitizeCell(itemC.status || "active"),
              note: _sanitizeCell(itemC.note || ""),
              createdAt: _isoDate(itemC.createdAt)
            };
        if (compMap[cK]) {
          var rowNumC = compMap[cK];
          infoCompAll.values[rowNumC - 1] = _buildMappedRow(infoCompAll, fieldsC, infoCompAll.values[rowNumC - 1]);
          compDirtyRows.push(rowNumC);
        } else {
          compAppendRows.push(_buildMappedRow(infoCompAll, fieldsC, null));
        }
        compWritten++;
      }
      if (compDirtyRows.length > 0) {
        _writeContiguousDirtyRows(shCompAll, infoCompAll.values, compDirtyRows, infoCompAll.writeWidth);
      }
      if (compAppendRows.length > 0) {
        _batchAppendRows(shCompAll, [infoCompAll.cols.name], infoCompAll, compAppendRows);
      }
      SpreadsheetApp.flush();
      var resSyncComps = _jsonResponse(true, "Merged " + compWritten + " companies into REGISTERED COMPANIES without overwriting existing rows.", { count: compWritten });
      _cacheReq(reqId, resSyncComps);
      return resSyncComps;
    }

    // 12. Complete Suite Non-Destructive Backup / Merge (Batched; never deletes/overwrites existing Sheet data)
    if (action === "backup_complete" || action === "backup_all_in_one" || action === "batch_backup_all") {
      var partRows = payload.partRows || [];
      if (partRows.length === 0 && Array.isArray(payload.parts)) {
        partRows = payload.parts.map(function(it) {
          return it.row || [
            it.id, it.name, it.cat || it.category, it.d, it.yuan, it.usd, it.salesPrice,
            it.company || it.companyName || "",
            it.shipping !== undefined ? it.shipping : it.shippingMethod,
            it.origin !== undefined ? it.origin : "",
            it.date || it.purchaseDate || ""
          ];
        });
      }
      var shB = _ensureSheet(ss, ["ALL PRODUCT", "ALL PRODUCTS"], ALL_PRODUCT_HEADERS);
      var infoB = _validateAndMapHeaders(shB, PRODUCT_HEADER_SCHEMA, ALL_PRODUCT_HEADERS);
      var arcShB = _ensureSheet(ss, ["ARCHIVED PRODUCTS", "Archived Products"], ARCHIVED_HEADERS, "#1e1b4b", "#f43f5e");
      var arcInfoB = _validateAndMapHeaders(arcShB, ARCHIVED_HEADER_SCHEMA, ARCHIVED_HEADERS);

      var existingParts = _readProductsFromInfo(infoB, shB.getName());
      var knownCatsB = {};
      var existingKeys = {};
      for (var ep = 0; ep < existingParts.length; ep++) {
        var epItem = existingParts[ep];
        if (epItem.cat) {
          knownCatsB[epItem.cat.toLowerCase()] = true;
          knownCatsB[epItem.cat.replace(/[\\/\\\\?*\\[\\]:]/g, "_").replace(/\\s+/g, "_").toLowerCase()] = true;
        }
        existingKeys[_normKey(epItem.name) + "||" + _normKey(epItem.companyName) + "||" + _normShip(epItem.shippingLabel !== undefined ? epItem.shippingLabel : epItem.shippingMethod)] = true;
      }

      var catStatesB = _listProductCategoryStates(ss, knownCatsB);
      var catInfosB = [];
      for (var cb = 0; cb < catStatesB.length; cb++) {
        catInfosB.push(catStatesB[cb].info);
        var stB = catStatesB[cb];
        for (var crB = 1; crB < stB.info.values.length; crB++) {
          var cidB = String(stB.info.values[crB][stB.info.cols.id] || "").trim().toLowerCase();
          if (cidB) stB.idToRowIdx[cidB] = crB;
        }
      }
      var idRegistryB = _buildIdRegistryFromInfos(infoB, arcInfoB, catInfosB);

      var newPartRowsToAppend = [];
      var addedProds = [];
      for (var prIdx = 0; prIdx < partRows.length; prIdx++) {
        var rArr = partRows[prIdx];
        if (!rArr || !String(rArr[1] || "").trim()) continue;
        var k3 = _normKey(rArr[1]) + "||" + _normKey(rArr[7]) + "||" + _normShip(rArr[8]);
        if (!existingKeys[k3]) {
          existingKeys[k3] = true;
          var nextId = _generateUniqueProductId(ss, rArr[0], idRegistryB);
          var prodToAdd = {
            id: nextId,
            name: String(rArr[1] || "").trim(),
            cat: String(rArr[2] || "General Spare Parts").trim(),
            d: _toNumber(rArr[3], 0),
            yuan: _toNumber(rArr[4], 0),
            usd: _toNumber(rArr[5], 0),
            salesPrice: _toNumber(rArr[6], 0),
            company: String(rArr[7] || "").trim(),
            shippingLabel: _formatShipLabel(rArr[8]),
            origin: _formatOriginLabel(rArr[9]),
            date: rArr[10] ? _isoDate(rArr[10]) : _isoDate(new Date())
          };
          newPartRowsToAppend.push(_buildMappedRow(infoB, _productFieldsForWrite(prodToAdd), null));
          addedProds.push(prodToAdd);
          existingParts.push(prodToAdd);

          var targetCatSt = _findMatchingCatState(catStatesB, prodToAdd.cat);
          if (targetCatSt && !targetCatSt.idToRowIdx[nextId.toLowerCase()]) {
            targetCatSt.idToRowIdx[nextId.toLowerCase()] = -1;
            targetCatSt.appendRows.push(_buildMappedRow(targetCatSt.info, _productFieldsForWrite(prodToAdd), null));
          }
        }
      }

      if (newPartRowsToAppend.length > 0) {
        _batchAppendRows(shB, [infoB.cols.id, infoB.cols.name], infoB, newPartRowsToAppend);
      }
      for (var cbFlush = 0; cbFlush < catStatesB.length; cbFlush++) {
        var stFlush = catStatesB[cbFlush];
        if (stFlush.appendRows.length > 0) {
          _batchAppendRows(stFlush.sheet, [stFlush.info.cols.id, stFlush.info.cols.name], stFlush.info, stFlush.appendRows);
        }
      }

      // Non-destructively batch merge missing companies, photos, compat
      if (Array.isArray(payload.companies) && payload.companies.length > 0) {
        var shCB = _ensureSheet(ss, ["REGISTERED COMPANIES", "Companies"], REGISTERED_COMPANIES_HEADERS);
        var infoCB = _validateAndMapHeaders(shCB, COMPANY_HEADER_SCHEMA, REGISTERED_COMPANIES_HEADERS);
        var seenC = {};
        for (var cc = 1; cc < infoCB.values.length; cc++) {
          var cN = _normKey(infoCB.values[cc][infoCB.cols.name]);
          if (cN) seenC[cN] = true;
        }
        var compAppend = [];
        for (var nc = 0; nc < payload.companies.length; nc++) {
          var co = payload.companies[nc];
          if (co && co.name && !seenC[_normKey(co.name)]) {
            seenC[_normKey(co.name)] = true;
            compAppend.push(_buildMappedRow(infoCB, {
              name: _sanitizeCell(co.name),
              phoneNo: _sanitizeCell(co.phoneNo || co.phone || "", true),
              whatsappNo: _sanitizeCell(co.whatsappNo || co.whatsapp || "", true),
              location: _sanitizeCell(co.location || ""),
              category: _sanitizeCell(co.category || "All LCD Screens"),
              contactPerson: _sanitizeCell(co.contactPerson || ""),
              status: _sanitizeCell(co.status || "active"),
              note: _sanitizeCell(co.note || ""),
              createdAt: _isoDate(co.createdAt)
            }, null));
          }
        }
        _batchAppendRows(shCB, [infoCB.cols.name], infoCB, compAppend);
      }

      if (Array.isArray(payload.photos) && payload.photos.length > 0) {
        var shPB = _ensureSheet(ss, ["Photos", "Photo", "Sawiro"], PHOTOS_HEADERS);
        var infoPB = _validateAndMapHeaders(shPB, PHOTOS_HEADER_SCHEMA, PHOTOS_HEADERS);
        var seenP = {};
        for (var cp = 1; cp < infoPB.values.length; cp++) {
          var pN = _normKey(infoPB.values[cp][infoPB.cols.name]);
          if (pN) seenP[pN] = true;
        }
        var photoAppend = [];
        for (var np = 0; np < payload.photos.length; np++) {
          var ph = payload.photos[np];
          if (ph && ph.name && !seenP[_normKey(ph.name)]) {
            seenP[_normKey(ph.name)] = true;
            photoAppend.push(_buildMappedRow(infoPB, {
              name: _sanitizeCell(ph.name),
              url: _sanitizeCell(ph.url || ph.link || ""),
              description: _sanitizeCell(ph.description || ""),
              brand: _sanitizeCell(ph.brand || ""),
              createdAt: _isoDate(ph.createdAt)
            }, null));
          }
        }
        _batchAppendRows(shPB, [infoPB.cols.name], infoPB, photoAppend);
      }

      if (Array.isArray(payload.compat) && payload.compat.length > 0) {
        var shCmB = _ensureSheet(ss, ["Compatible LCDs", "Compatibility", "Fits"], COMPAT_HEADERS);
        var infoCmB = _validateAndMapHeaders(shCmB, COMPAT_HEADER_SCHEMA, COMPAT_HEADERS);
        var seenCm = {};
        for (var cci = 1; cci < infoCmB.values.length; cci++) {
          var cmN = _normKey(infoCmB.values[cci][infoCmB.cols.lcd]);
          if (cmN) seenCm[cmN] = true;
        }
        var compatAppend = [];
        for (var nci = 0; nci < payload.compat.length; nci++) {
          var cm = payload.compat[nci];
          if (cm && cm.lcd && !seenCm[_normKey(cm.lcd)]) {
            seenCm[_normKey(cm.lcd)] = true;
            compatAppend.push(_buildMappedRow(infoCmB, {
              lcd: _sanitizeCell(cm.lcd),
              fits: _sanitizeCell(cm.fits || ""),
              note: _sanitizeCell(cm.note || "")
            }, null));
          }
        }
        _batchAppendRows(shCmB, [infoCmB.cols.lcd], infoCmB, compatAppend);
      }

      _syncAllPriceSnapshotRows(ss, existingParts);
      _appendSyncLog(ss, "app", "backup_complete", "OK", "Non-destructive merge complete (" + addedProds.length + " new products added, existing rows preserved)", 0, "");
      SpreadsheetApp.flush();

      var resBackup = _jsonResponse(true, "Backup merged safely (" + addedProds.length + " new products added; " + (existingParts.length - addedProds.length) + " existing records preserved).", {
        existingCount: existingParts.length - addedProds.length,
        addedCount: addedProds.length
      });
      _cacheReq(reqId, resBackup);
      return resBackup;
    }

    return _jsonResponse(false, "Unknown action: " + action, null, "UNKNOWN_ACTION");
  } catch (err) {
    var errCode = (err && err.errorCode) ? String(err.errorCode) : "INTERNAL_ERROR";
    var errMsg = err && err.message ? err.message : String(err);
    return _jsonResponse(false, errMsg, null, errCode);
  } finally {
    if (hasLock) {
      try {
        lock.releaseLock();
      } catch (e2) {
        Logger.log("Lock release failed: " + (e2 && e2.message ? e2.message : String(e2)));
      }
    }
  }
}

function _cacheReq(reqId, textOutput) {
  if (!reqId) return;
  try {
    CacheService.getScriptCache().put("req_" + reqId, textOutput.getContent(), 300);
  } catch (e) {
    Logger.log("Idempotency cache write failed: " + (e && e.message ? e.message : String(e)));
  }
}
`;
}
