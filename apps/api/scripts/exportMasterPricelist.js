import { roundRatio } from "../lib/enterprisePricingEngine.js";
import { readSavedEnterprisePricing } from "../lib/enterprisePricingReads.js";
import fs from "fs";
import crypto from "crypto";
import path from "path";
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import {
  categories,
  localLinePackageMeta,
  localLineProductMeta,
  packages,
  productPricingProfiles,
  products,
  productSales,
  vendors
} from "../schema.js";
import {
  computeProductPricingSnapshot,
  isSourcePricingVendor
} from "../lib/productPricing.js";
import { ensureLocalLineSyncSchema, ensureProductPricingSchema, getDb, getPool, isMissingTableError } from "../db.js";
import { getPricelistPublishWeek, recordGoogleDrivePublish } from "../lib/googleDrivePublishing.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../../");
const args = process.argv.slice(2);
const GOOGLE_PRICELIST_VENDOR_KEYWORDS = ["deck family farm", "creamy cow", "hyland"];

const ORDERED_COLUMN_NAMES = [
  "id",
  "localLineProductID",
  "category",
  "vendor",
  "productName",
  "retailSalesPrice",
  "dff_unit_of_measure",
  "packageName",
  "lowest_weight",
  "highest_weight",
  "sale",
  "saleDiscount",
  "squareSalePrice",
  "packageCount",
  "description",
  "FFCSAFactor",
  "avgWeightUsed",
  "packageQuantityUsed",
  "ffcsaPurchasePrice",
  "ffcsaMemberSalesPrice",
  "memberMarkup",
  "track_inventory",
  "visible",
  "remoteSyncStatus",
  "remoteSyncedAt"
];
const SIMPLE_PRICES_SHEET_NAME = "simple prices";
const SIMPLE_PRICE_COLUMN_NAMES = [
  "category",
  "vendor",
  "productName",
  "retailSalesPrice",
  "dff_unit_of_measure",
  "packageName",
  "sale",
  "saleDiscount",
  "squareSalePrice",
  "ffcsaMemberSalesPrice",
  "id"
];
const INTRO_NOTE_ROW_INDEX = 14;
const RECENT_PRICE_COLOR = { red: 1, green: 0.949, blue: 0.6 };
const OUT_OF_STOCK_COLOR = { red: 1, green: 0.749, blue: 0.502 };
const COLUMN_INDEX_BY_NAME = new Map(ORDERED_COLUMN_NAMES.map((name, index) => [name, index]));
const PRICE_SHEET_CURRENCY_COLUMNS = [
  "retailSalesPrice",
  "squareSalePrice",
  "ffcsaPurchasePrice",
  "ffcsaMemberSalesPrice"
];
const PRICE_SHEET_PERCENT_COLUMNS = [
  "FFCSAFactor",
  "memberMarkup",
  "saleDiscount"
];
const PRICE_SHEET_NUMBER_COLUMNS = [
  { key: "avgWeightUsed", pattern: "0.000" },
  { key: "packageQuantityUsed", pattern: "0" },
  { key: "packageCount", pattern: "0" }
];

function hasFlag(flag) {
  return args.includes(`--${flag}`);
}

function getArg(name) {
  const prefix = `--${name}=`;
  const value = args.find((arg) => arg.startsWith(prefix));
  return value ? value.slice(prefix.length) : null;
}

function resolveFromRepoRoot(targetPath) {
  if (!targetPath) return targetPath;
  return path.isAbsolute(targetPath)
    ? targetPath
    : path.resolve(repoRoot, targetPath);
}

function base64UrlEncode(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  return buffer
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function columnIndexToLetter(index) {
  let column = "";
  let remainder = index;
  while (remainder > 0) {
    const letterIndex = (remainder - 1) % 26;
    column = String.fromCharCode(65 + letterIndex) + column;
    remainder = Math.floor((remainder - 1) / 26);
  }
  return column;
}

function getColumnLetterByName(columnName) {
  const index = COLUMN_INDEX_BY_NAME.get(columnName);
  if (!Number.isFinite(index)) {
    throw new Error(`Unknown Google pricelist column: ${columnName}`);
  }
  return columnIndexToLetter(index + 1);
}

export function buildSimplePricelistValues(sheetValues, sourceSheetName) {
  const sourceColumns = SIMPLE_PRICE_COLUMN_NAMES.map((name) => {
    const index = sheetValues[0].indexOf(name);
    if (index < 0) throw new Error(`Missing source pricelist column: ${name}`);
    return columnIndexToLetter(index + 1);
  });
  const source = `'${sourceSheetName.replace(/'/g, "''")}'`;
  const values = [
    [...SIMPLE_PRICE_COLUMN_NAMES],
    ...sheetValues.slice(1).map((_row, index) => sourceColumns.map((column) => {
      const reference = `${source}!$${column}$${index + 2}`;
      // Reference the calculated source cells instead of copying formulas whose
      // inputs are intentionally absent from this simpler view. Preserve blanks.
      return `=IF(${reference}="","",${reference})`;
    }))
  ];
  Object.defineProperties(values, {
    highlightedRowIndices: { value: sheetValues.highlightedRowIndices || [] },
    outOfStockRowIndices: { value: sheetValues.outOfStockRowIndices || [] }
  });
  return values;
}

function toNumber(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function toBooleanLabel(value) {
  return value ? "True" : "False";
}

function isSaleEnabled(value) {
  return value === true || value === 1 ||
    (typeof value === "string" && ["true", "1"].includes(value.trim().toLowerCase()));
}

function formatDateTime(value) {
  if (!value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toISOString();
}

function toSheetValue(value) {
  return value === null || typeof value === "undefined" ? "" : value;
}

function flattenSheetText(value) {
  return String(value || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/p>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeVendorName(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeSheetTitle(value) {
  return String(value || "").trim().toLowerCase();
}

function isMembershipCategoryName(value) {
  return String(value || "").trim().toLowerCase() === "membership";
}

export function isGooglePricelistVendorName(name) {
  const normalized = normalizeVendorName(name);
  return GOOGLE_PRICELIST_VENDOR_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function buildPackageSummary(packageRows = [], unitOfMeasure = "each") {
  return packageRows
    .map((row) => {
      const details = [];
      if (unitOfMeasure === "lbs" && toNumber(row.averageWeight) !== null && Number(row.averageWeight) > 0) {
        details.push(`${row.averageWeight} lb avg`);
      }
      if (row.quantity > 1) details.push(`${row.quantity} ea`);
      return `${row.name || `Package ${row.id}`}${details.length ? ` (${details.join(" · ")})` : ""}`;
    })
    .join(", ");
}

function buildIntroductionValues(metadata) {
  return [
    ["Master Pricelist - Full Farm CSA"],
    ["Generated from the store pricing snapshot and synced automatically."],
    [],
    ["Metadata"],
    ["Sync time (UTC)", metadata.syncTimeUtc],
    ["Environment", metadata.environment],
    ["Generated by", "apps/api/scripts/exportMasterPricelist.js"],
    ["Source", "Saved enterprise pricing where available; legacy product pricing otherwise"],
    ["Sort order", "category, productName"],
    ["Google sheet", metadata.spreadsheetSummary],
    ["Sheets included", `Introduction, prices, ${SIMPLE_PRICES_SHEET_NAME}`],
    ["Vendor filter", metadata.vendorSummary],
    [],
    ["Notes"],
    ["Highlight note", "Orange rows have Stock on Farm set to No. Yellow rows have price changes in the last 2 weeks. Orange takes precedence when both apply."],
    ["retailSalesPrice", "Saved Square unit price, or FF unit price for products not sold in Square; legacy retail for unmigrated products"],
    ["FFCSAFactor", "FFCSA factor used only in the FFCSA online-store purchase price formula"],
    ["avgWeightUsed", "For weight-based products, the sheet uses the average of lowest_weight and highest_weight"],
    ["packageQuantityUsed", "For each-based products, the sheet uses this package quantity in the purchase price formula"],
    ["packageName", "Combined package summary for the product"],
    ["squareSalePrice", "Shown only for sale items. It is the Square / farmers-market sell price and is calculated from retailSalesPrice with the sale discount only."],
    ["ffcsaPurchasePrice", "Saved Buy Price multiplied by the selected package weight/quantity; legacy formula for unmigrated products"],
    ["ffcsaMemberSalesPrice", "Saved FF package selling price, including a confirmed active FF sale; legacy formula for unmigrated products"],
    ["Sync behavior", "Google sync refreshes the configured prices tab and its simple prices view"]
  ];
}

function toTimestamp(value) {
  if (!value) return 0;
  const timestamp = new Date(value).getTime();
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function hasRecentPriceOrSaleChange(profile, saleRow, windowDays = 14) {
  const cutoff = Date.now() - windowDays * 24 * 60 * 60 * 1000;
  return toTimestamp(profile?.priceChangedAt) >= cutoff;
}

async function getServiceAccountAccessToken(credentialsPath) {
  const resolvedPath = resolveFromRepoRoot(credentialsPath);
  const credentials = JSON.parse(fs.readFileSync(resolvedPath, "utf8"));
  const issuedAt = Math.floor(Date.now() / 1000);
  const expiresAt = issuedAt + 60 * 60;

  const header = { alg: "RS256", typ: "JWT" };
  const claimSet = {
    iss: credentials.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets",
    aud: credentials.token_uri || "https://oauth2.googleapis.com/token",
    iat: issuedAt,
    exp: expiresAt
  };

  const unsignedToken = `${base64UrlEncode(JSON.stringify(header))}.${base64UrlEncode(JSON.stringify(claimSet))}`;
  const signature = crypto
    .createSign("RSA-SHA256")
    .update(unsignedToken)
    .sign(credentials.private_key);
  const signedJwt = `${unsignedToken}.${base64UrlEncode(signature)}`;

  const response = await fetch(credentials.token_uri, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: signedJwt
    })
  });

  if (!response.ok) {
    throw new Error(`Google token request failed: ${response.status} ${response.statusText}`);
  }

  const payload = await response.json();
  return payload.access_token;
}

async function googleSheetRequest(url, options) {
  const response = await fetch(url, options);
  if (response.ok) {
    return response;
  }

  const text = await response.text();
  throw new Error(`Google Sheets request failed: ${response.status} ${response.statusText} ${text}`);
}

async function getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName, createIfMissing = false }) {
  const response = await googleSheetRequest(
    `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}?fields=sheets.properties`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`
      }
    }
  );

  const payload = await response.json();
  const sheets = payload.sheets || [];
  const exactMatch = sheets.find(
    (sheet) => String(sheet?.properties?.title || "") === String(sheetName)
  );
  let matchingSheet =
    exactMatch ||
    sheets.find(
      (sheet) =>
        normalizeSheetTitle(sheet?.properties?.title) === normalizeSheetTitle(sheetName)
    );

  if (!matchingSheet && createIfMissing) {
    const createResponse = await googleSheetRequest(
      `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify({ requests: [{ addSheet: { properties: { title: sheetName } } }] })
      }
    );
    const created = await createResponse.json();
    matchingSheet = { properties: created.replies?.[0]?.addSheet?.properties };
  }

  if (!matchingSheet?.properties?.sheetId && matchingSheet?.properties?.sheetId !== 0) {
    const availableTabs = sheets
      .map((sheet) => sheet?.properties?.title)
      .filter(Boolean)
      .join(", ");
    throw new Error(
      `Google Sheet tab not found: ${sheetName}${availableTabs ? ` (available: ${availableTabs})` : ""}`
    );
  }

  return {
    sheetId: Number(matchingSheet.properties.sheetId),
    sheetName: String(matchingSheet.properties.title || sheetName),
    rowCount: Number(matchingSheet.properties?.gridProperties?.rowCount || 0),
    columnCount: Number(matchingSheet.properties?.gridProperties?.columnCount || 0)
  };
}

async function formatGoogleSheetHeader({
  accessToken,
  spreadsheetId,
  sheetName,
  columnCount
}) {
  const { sheetId } = await getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName });
  const safeColumnCount = Math.max(Number(columnCount) || 1, 1);

  await googleSheetRequest(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      requests: [
        {
          updateSheetProperties: {
            properties: {
              sheetId,
              gridProperties: {
                frozenRowCount: 1
              }
            },
            fields: "gridProperties.frozenRowCount"
          }
        },
        {
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: 0,
              endRowIndex: 1,
              startColumnIndex: 0,
              endColumnIndex: safeColumnCount
            },
            cell: {
              userEnteredFormat: {
                textFormat: {
                  bold: true
                }
              }
            },
            fields: "userEnteredFormat.textFormat.bold"
          }
        }
      ]
    })
  });
}

async function formatGooglePricelistColumns({
  accessToken,
  spreadsheetId,
  sheetName,
  rowCount,
  columnNames = ORDERED_COLUMN_NAMES
}) {
  const { sheetId } = await getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName });
  const safeRowCount = Math.max(Number(rowCount) || 1, 1);
  if (safeRowCount <= 1) return;
  const columnIndexByName = new Map(columnNames.map((name, index) => [name, index]));
  const requests = [];

  PRICE_SHEET_CURRENCY_COLUMNS.forEach((columnName) => {
    const index = columnIndexByName.get(columnName);
    if (!Number.isFinite(index)) return;
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: safeRowCount,
          startColumnIndex: index,
          endColumnIndex: index + 1
        },
        cell: {
          userEnteredFormat: {
            numberFormat: {
              type: "CURRENCY",
              pattern: "$#,##0.00"
            }
          }
        },
        fields: "userEnteredFormat.numberFormat"
      }
    });
  });

  PRICE_SHEET_PERCENT_COLUMNS.forEach((columnName) => {
    const index = columnIndexByName.get(columnName);
    if (!Number.isFinite(index)) return;
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: safeRowCount,
          startColumnIndex: index,
          endColumnIndex: index + 1
        },
        cell: {
          userEnteredFormat: {
            numberFormat: {
              type: "PERCENT",
              pattern: "0.00%"
            }
          }
        },
        fields: "userEnteredFormat.numberFormat"
      }
    });
  });

  PRICE_SHEET_NUMBER_COLUMNS.forEach(({ key, pattern }) => {
    const index = columnIndexByName.get(key);
    if (!Number.isFinite(index)) return;
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: safeRowCount,
          startColumnIndex: index,
          endColumnIndex: index + 1
        },
        cell: {
          userEnteredFormat: {
            numberFormat: {
              type: "NUMBER",
              pattern
            }
          }
        },
        fields: "userEnteredFormat.numberFormat"
      }
    });
  });

  if (!requests.length) return;

  await googleSheetRequest(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ requests })
  });
}

export async function formatGoogleSheetHighlightedRows({
  accessToken,
  spreadsheetId,
  sheetName,
  columnCount,
  rowCount,
  highlightedRowIndices = [],
  outOfStockRowIndices = []
}) {
  const sheetInfo = await getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName });
  const { sheetId } = sheetInfo;
  const safeColumnCount = Math.max(
    Number(columnCount) || 1,
    Number(sheetInfo.columnCount) || 1,
    1
  );
  const safeRowCount = Math.max(Number(rowCount) || 1, 1);
  const safeGridRowCount = Math.max(
    safeRowCount,
    Number(sheetInfo.rowCount) || 0,
    1
  );
  const requests = [];

  if (safeGridRowCount > 1) {
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 1,
          endRowIndex: safeGridRowCount,
          startColumnIndex: 0,
          endColumnIndex: safeColumnCount
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: {
              red: 1,
              green: 1,
              blue: 1
            }
          }
        },
        fields: "userEnteredFormat.backgroundColor"
      }
    });
  }

  const rowColors = new Map(highlightedRowIndices.map((rowIndex) => [rowIndex, RECENT_PRICE_COLOR]));
  for (const rowIndex of outOfStockRowIndices) {
    rowColors.set(rowIndex, OUT_OF_STOCK_COLOR);
  }
  for (const [rowIndex, backgroundColor] of rowColors) {
    if (!Number.isInteger(rowIndex) || rowIndex < 1 || rowIndex >= safeRowCount) continue;
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: rowIndex,
          endRowIndex: rowIndex + 1,
          startColumnIndex: 0,
          endColumnIndex: safeColumnCount
        },
        cell: {
          userEnteredFormat: {
            backgroundColor
          }
        },
        fields: "userEnteredFormat.backgroundColor"
      }
    });
  }

  if (!requests.length) return;

  await googleSheetRequest(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ requests })
  });
}

async function formatSimplePricelistLayout({ accessToken, spreadsheetId, sheetName, rowCount }) {
  const { sheetId } = await getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName });
  const range = {
    sheetId, startRowIndex: 0, endRowIndex: rowCount,
    startColumnIndex: 0, endColumnIndex: SIMPLE_PRICE_COLUMN_NAMES.length
  };
  const columnWidths = [190, 200, 240, 110, 120, 230, 65, 100, 115, 150, 90];
  const requests = [
    { repeatCell: {
      range,
      cell: { userEnteredFormat: { wrapStrategy: "WRAP", verticalAlignment: "MIDDLE" } },
      fields: "userEnteredFormat.wrapStrategy,userEnteredFormat.verticalAlignment"
    } },
    ...columnWidths.map((pixelSize, index) => ({ updateDimensionProperties: {
      range: { sheetId, dimension: "COLUMNS", startIndex: index, endIndex: index + 1 },
      properties: { pixelSize }, fields: "pixelSize"
    } })),
    { setBasicFilter: { filter: { range } } },
    { autoResizeDimensions: { dimensions: {
      sheetId, dimension: "ROWS", startIndex: 0, endIndex: rowCount
    } } }
  ];
  await googleSheetRequest(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ requests })
  });
}

async function formatGoogleSheetNoteRow({
  accessToken,
  spreadsheetId,
  sheetName,
  rowIndex,
  columnCount
}) {
  const { sheetId } = await getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName });
  const safeColumnCount = Math.max(Number(columnCount) || 1, 1);
  const safeRowIndex = Math.max(Number(rowIndex) || 0, 0);

  await googleSheetRequest(`https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}:batchUpdate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      requests: [
        {
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: safeRowIndex,
              endRowIndex: safeRowIndex + 1,
              startColumnIndex: 0,
              endColumnIndex: safeColumnCount
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: {
                  red: 1,
                  green: 0.949,
                  blue: 0.6
                },
                textFormat: {
                  bold: true
                }
              }
            },
            fields: "userEnteredFormat.backgroundColor,userEnteredFormat.textFormat.bold"
          }
        }
      ]
    })
  });
}

export async function updateGoogleSheet({ accessToken, spreadsheetId, sheetName, values, createIfMissing = false }) {
  const sheetInfo = await getGoogleSheetInfo({ accessToken, spreadsheetId, sheetName, createIfMissing });
  const resolvedSheetName = sheetInfo.sheetName;
  const quotedSheetName = `'${resolvedSheetName.replace(/'/g, "''")}'`;
  const encodedSheet = encodeURIComponent(quotedSheetName);
  const columnCount = values.reduce((max, row) => Math.max(max, row?.length || 0), 1);
  const rowCount = values.length || 1;
  const endColumn = columnIndexToLetter(columnCount);
  const range = `${quotedSheetName}!A1:${endColumn}${rowCount}`;
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${spreadsheetId}/values`;

  // Clear the entire tab, including rows beyond the new export and old sale formulas.
  await googleSheetRequest(`${baseUrl}/${encodedSheet}:clear`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({})
  });

  await googleSheetRequest(
    `${baseUrl}/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        range,
        majorDimension: "ROWS",
        values
      })
    }
  );

  return { columnCount, rowCount, sheetName: resolvedSheetName };
}

async function syncPricelistToGoogleSheet(sheetValues, introductionValues) {
  const credentialsPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
  const spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID;
  const sheetName = process.env.GOOGLE_SHEETS_TAB_NAME || "prices";

  if (!credentialsPath || !spreadsheetId || !sheetName) {
    throw new Error("Missing GOOGLE_APPLICATION_CREDENTIALS, GOOGLE_SHEETS_SPREADSHEET_ID, or GOOGLE_SHEETS_TAB_NAME.");
  }

  const accessToken = await getServiceAccountAccessToken(credentialsPath);
  const priceSheetUpdate = await updateGoogleSheet({
    accessToken,
    spreadsheetId,
    sheetName,
    values: sheetValues
  });
  await formatGoogleSheetHeader({
    accessToken,
    spreadsheetId,
    sheetName,
    columnCount: priceSheetUpdate.columnCount
  });
  await formatGooglePricelistColumns({
    accessToken,
    spreadsheetId,
    sheetName,
    rowCount: priceSheetUpdate.rowCount
  });
  await formatGoogleSheetHighlightedRows({
    accessToken,
    spreadsheetId,
    sheetName,
    columnCount: priceSheetUpdate.columnCount,
    rowCount: priceSheetUpdate.rowCount,
    highlightedRowIndices: sheetValues.highlightedRowIndices,
    outOfStockRowIndices: sheetValues.outOfStockRowIndices
  });
  console.log(`Google Sheet updated: ${spreadsheetId} (${sheetName})`);

  const simpleValues = buildSimplePricelistValues(sheetValues, priceSheetUpdate.sheetName);
  const simpleSheetUpdate = await updateGoogleSheet({
    accessToken,
    spreadsheetId,
    sheetName: SIMPLE_PRICES_SHEET_NAME,
    values: simpleValues,
    createIfMissing: true
  });
  await formatGoogleSheetHeader({
    accessToken, spreadsheetId, sheetName: simpleSheetUpdate.sheetName,
    columnCount: simpleSheetUpdate.columnCount
  });
  await formatGooglePricelistColumns({
    accessToken, spreadsheetId, sheetName: simpleSheetUpdate.sheetName,
    rowCount: simpleSheetUpdate.rowCount, columnNames: SIMPLE_PRICE_COLUMN_NAMES
  });
  await formatGoogleSheetHighlightedRows({
    accessToken, spreadsheetId, sheetName: simpleSheetUpdate.sheetName,
    columnCount: simpleSheetUpdate.columnCount, rowCount: simpleSheetUpdate.rowCount,
    highlightedRowIndices: simpleValues.highlightedRowIndices,
    outOfStockRowIndices: simpleValues.outOfStockRowIndices
  });
  await formatSimplePricelistLayout({
    accessToken, spreadsheetId, sheetName: simpleSheetUpdate.sheetName,
    rowCount: simpleSheetUpdate.rowCount
  });
  console.log(`Google Sheet updated: ${spreadsheetId} (${simpleSheetUpdate.sheetName})`);

  const introSheetName = process.env.GOOGLE_SHEETS_INTRO_TAB_NAME || "Introduction";
  const introSheetUpdate = await updateGoogleSheet({
    accessToken,
    spreadsheetId,
    sheetName: introSheetName,
    values: introductionValues
  });
  await formatGoogleSheetNoteRow({
    accessToken,
    spreadsheetId,
    sheetName: introSheetName,
    rowIndex: introductionValues.noteRowIndex || 0,
    columnCount: introSheetUpdate.columnCount
  });
  console.log(`Google Sheet updated: ${spreadsheetId} (${introSheetName})`);
  return { spreadsheetId };
}

async function buildSheetValues({ vendorNameMatcher = isGooglePricelistVendorName } = {}) {
  const db = getDb();
  await ensureLocalLineSyncSchema();
  await ensureProductPricingSchema();

  const [
    productRows,
    packageRows,
    profileRows,
    saleRows,
    categoryRows,
    vendorRows,
    productMetaRows
  ] = await Promise.all([
    db.select().from(products),
    db.select().from(packages),
    db.select().from(productPricingProfiles),
    db.select().from(productSales),
    db.select().from(categories),
    db.select().from(vendors),
    db.select({ productId: localLineProductMeta.productId, localLineProductId: localLineProductMeta.localLineProductId }).from(localLineProductMeta)
  ]);

  let packageMetaRows = [];
  try {
    packageMetaRows = await db.select().from(localLinePackageMeta);
  } catch (error) {
    if (!isMissingTableError(error, "local_line_package_meta")) {
      throw error;
    }
  }

  const enterprisePrices=await readSavedEnterprisePricing(getPool());
  let bundleProductIds=[];
  try { bundleProductIds=(await getPool().query('SELECT product_id AS id FROM enterprise_bundle_legacy_products'))[0].map(r=>Number(r.id)); }
  catch(error){if(error.code!=='ER_NO_SUCH_TABLE')throw error;}
  return buildPricelistSheetValues({
    enterprisePrices,bundleProductIds,productRows, packageRows, profileRows, saleRows, categoryRows, vendorRows,
    productMetaRows, packageMetaRows, vendorNameMatcher
  });
}

export function buildPricelistSheetValues({
  productRows = [],
  enterprisePrices = new Map(),
  bundleProductIds = [],
  packageRows = [],
  profileRows = [],
  saleRows = [],
  categoryRows = [],
  vendorRows = [],
  productMetaRows = [],
  packageMetaRows = [],
  vendorNameMatcher = isGooglePricelistVendorName
} = {}) {
  const categoryMap = new Map(categoryRows.map((row) => [Number(row.id), row.name || "Uncategorized"]));
  const vendorMap = new Map(vendorRows.map((row) => [Number(row.id), row]));
  const saleByProductId = new Map(saleRows.map((row) => [Number(row.productId), row]));
  const profileByProductId = new Map(profileRows.map((row) => [Number(row.productId), row]));
  const localLineIdByProductId = new Map(productMetaRows.map((row) => [Number(row.productId), Number(row.localLineProductId)]));
  const packageMetaByPackageId = new Map(packageMetaRows.map((row) => [Number(row.packageId), row]));
  const packagesByProductId = packageRows.reduce((acc, row) => {
    const key = Number(row.productId);
    const list = acc.get(key) || [];
    list.push(row);
    acc.set(key, list);
    return acc;
  }, new Map());

  const matchedVendorNames = new Set();
  const filteredProducts = productRows
    .filter((row) => {
      if (row.isDeleted || bundleProductIds.includes(Number(row.id))) return false;
      if (isMembershipCategoryName(categoryMap.get(Number(row.categoryId)))) return false;
      if (typeof vendorNameMatcher !== "function") return true;
      const vendorName = vendorMap.get(Number(row.vendorId))?.name || "";
      const matches = vendorNameMatcher(vendorName, row);
      if (matches) {
        matchedVendorNames.add(vendorName);
      }
      return matches;
    })
    .slice()
    .sort((left, right) => {
      const leftCategory = String(categoryMap.get(Number(left.categoryId)) || "Uncategorized");
      const rightCategory = String(categoryMap.get(Number(right.categoryId)) || "Uncategorized");
      return (
        leftCategory.localeCompare(rightCategory) ||
        String(left.name || "").localeCompare(String(right.name || ""))
      );
    });

  const sheetValues = [ORDERED_COLUMN_NAMES];
  const highlightedRowIndices = [];
  const outOfStockRowIndices = [];

  for (const product of filteredProducts) {
    const productId = Number(product.id);
    const pricingProfile = profileByProductId.get(productId) || null;
    const saleRow = saleByProductId.get(productId) || null;
    const snapshot = computeProductPricingSnapshot({
      product,
      packages: packagesByProductId.get(productId) || [],
      packageMetaByPackageId,
      vendor: vendorMap.get(Number(product.vendorId)) || null,
      profile: {
        ...pricingProfile,
        productId,
        // Match Products: an explicit sale record overrides the profile, including false.
        onSale: isSaleEnabled(saleRow?.onSale ?? pricingProfile?.onSale ?? false),
        saleDiscount: saleRow?.saleDiscount ?? pricingProfile?.saleDiscount ?? 0
      }
    });

    const vendor = vendorMap.get(Number(product.vendorId)) || null;
    const usesSourcePricing = isSourcePricingVendor(vendor);
    const chosenPackageRow =
      snapshot.packageRows
        .filter((row) => toNumber(row.basePrice) !== null)
        .sort((left, right) => Number(left.basePrice) - Number(right.basePrice))[0] || null;
    const rowNumber = sheetValues.length + 1;
    const retailSalesPriceCol = getColumnLetterByName("retailSalesPrice");
    const unitOfMeasureCol = getColumnLetterByName("dff_unit_of_measure");
    const lowestWeightCol = getColumnLetterByName("lowest_weight");
    const highestWeightCol = getColumnLetterByName("highest_weight");
    const sourceMultiplierCol = getColumnLetterByName("FFCSAFactor");
    const avgWeightUsedCol = getColumnLetterByName("avgWeightUsed");
    const packageQuantityUsedCol = getColumnLetterByName("packageQuantityUsed");
    const purchasePriceCol = getColumnLetterByName("ffcsaPurchasePrice");
    const memberMarkupCol = getColumnLetterByName("memberMarkup");
    const saleCol = getColumnLetterByName("sale");
    const saleDiscountCol = getColumnLetterByName("saleDiscount");
    const customerSaleShareFormula = `IF(${saleCol}${rowNumber},${saleDiscountCol}${rowNumber},0)`;
    const purchaseFormula = `=IF(LOWER(${unitOfMeasureCol}${rowNumber})="lbs",IF(OR(${retailSalesPriceCol}${rowNumber}="",${avgWeightUsedCol}${rowNumber}=""),"",ROUND(${retailSalesPriceCol}${rowNumber}*${avgWeightUsedCol}${rowNumber}*${sourceMultiplierCol}${rowNumber},2)),IF(OR(${retailSalesPriceCol}${rowNumber}="",${packageQuantityUsedCol}${rowNumber}=""),"",ROUND(${retailSalesPriceCol}${rowNumber}*${packageQuantityUsedCol}${rowNumber}*${sourceMultiplierCol}${rowNumber},2)))`;
    const memberFormulaBody = `IF(OR(${purchasePriceCol}${rowNumber}="",${memberMarkupCol}${rowNumber}=""),"",ROUND(${purchasePriceCol}${rowNumber}*(1+${memberMarkupCol}${rowNumber})*(1-${customerSaleShareFormula}),2))`;
    const memberFormula = `=${memberFormulaBody}`;
    const squareSalePriceFormulaBody = `IF(${retailSalesPriceCol}${rowNumber}="","",ROUND(${retailSalesPriceCol}${rowNumber}*(1-${customerSaleShareFormula}),2))`;
    const squareSalePriceFormula = `=IF(${saleCol}${rowNumber},${squareSalePriceFormulaBody},"")`;
    const isWeightBasedSourcePricing =
      usesSourcePricing && String(snapshot.profile.unitOfMeasure || "").toLowerCase() === "lbs";
    const isEachBasedSourcePricing =
      usesSourcePricing && String(snapshot.profile.unitOfMeasure || "").toLowerCase() !== "lbs";
    const saleEnabled = Boolean(snapshot.profile.onSale);
    const rowValues = {
      id: productId,
      localLineProductID: localLineIdByProductId.get(productId) || "",
      category: categoryMap.get(Number(product.categoryId)) || "Uncategorized",
      vendor: vendor?.name || "",
      productName: product.name || "",
      packageName: buildPackageSummary(snapshot.packageRows, snapshot.profile.unitOfMeasure),
      retailSalesPrice: usesSourcePricing ? snapshot.profile.sourceUnitPrice : "",
      lowest_weight: isWeightBasedSourcePricing ? snapshot.profile.minWeight : "",
      highest_weight: isWeightBasedSourcePricing ? snapshot.profile.maxWeight : "",
      dff_unit_of_measure: usesSourcePricing ? snapshot.profile.unitOfMeasure : "",
      sale: saleEnabled ? "TRUE" : "",
      saleDiscount: saleEnabled ? snapshot.profile.saleDiscount : "",
      squareSalePrice: saleEnabled ? squareSalePriceFormula : "",
      packageCount: snapshot.packageRows.length,
      description: flattenSheetText(product.description),
      FFCSAFactor: usesSourcePricing ? snapshot.profile.sourceMultiplier : "",
      avgWeightUsed:
        isWeightBasedSourcePricing
          ? `=IF(AND(${lowestWeightCol}${rowNumber}<>"",${highestWeightCol}${rowNumber}<>""),AVERAGE(${lowestWeightCol}${rowNumber},${highestWeightCol}${rowNumber}),IF(${lowestWeightCol}${rowNumber}<>"",${lowestWeightCol}${rowNumber},IF(${highestWeightCol}${rowNumber}<>"",${highestWeightCol}${rowNumber},"")))`
          : "",
      packageQuantityUsed:
        isEachBasedSourcePricing
          ? (chosenPackageRow ? Number(chosenPackageRow.quantity || 1) : 1)
          : "",
      ffcsaPurchasePrice: purchaseFormula,
      ffcsaMemberSalesPrice: memberFormula,
      memberMarkup: snapshot.profile.memberMarkup,
      track_inventory: toBooleanLabel(Boolean(product.trackInventory)),
      visible: toBooleanLabel(Boolean(product.visible)),
      remoteSyncStatus: snapshot.profile.remoteSyncStatus || "",
      remoteSyncedAt: formatDateTime(snapshot.profile.remoteSyncedAt)
    };

    const enterprise=enterprisePrices.get(productId);
    if(enterprise){
      const {input,output}=enterprise;
      const price=output.packages.slice().sort((a,b)=>a.localLineSaleCents-b.localLineSaleCents)[0];
      const definition=input.packages.find(p=>p.packageId===price?.packageId);
      const factor=input.pricingUnit==='lb'?(price?.averageWeightMilliPounds||0)/1000:(price?.quantity||1);
      Object.assign(rowValues,{
        retailSalesPrice:(output.squareUnitCents??output.csaUnitCents)/100,
        dff_unit_of_measure:input.pricingUnit==='lb'?'lbs':'each',
        lowest_weight:definition?.minWeight??'',highest_weight:definition?.maxWeight??'',
        FFCSAFactor:'',avgWeightUsed:input.pricingUnit==='lb'?factor:'',packageQuantityUsed:input.pricingUnit==='each'?factor:'',
        ffcsaPurchasePrice:roundRatio(BigInt(output.buyFromTenThousandths)*BigInt(input.pricingUnit==='lb'?price.averageWeightMilliPounds:price.quantity*1000),100000n)/100,
        ffcsaMemberSalesPrice:price?.localLineSaleCents==null?'':price.localLineSaleCents/100,
        memberMarkup:output.appliedMarkupBp/10000,
        sale:price?.localLineSaleCents<price?.localLineRegularCents?"TRUE":"",
        saleDiscount:price?.localLineRegularCents?1-price.localLineSaleCents/price.localLineRegularCents:0,
        squareSalePrice:price?.squareSaleCents==null?'':price.squareSaleCents/100,
        remoteSyncStatus:'Review & Publish',remoteSyncedAt:''
      });
    }
    if (hasRecentPriceOrSaleChange(profileByProductId.get(productId) || null, saleRow)) {
      highlightedRowIndices.push(sheetValues.length);
    }

    if (product.stockOnFarm === 0 || product.stockOnFarm === false) {
      outOfStockRowIndices.push(sheetValues.length);
    }

    sheetValues.push(
      ORDERED_COLUMN_NAMES.map((column) => toSheetValue(rowValues[column]))
    );
  }

  Object.defineProperties(sheetValues, {
    highlightedRowIndices: { value: highlightedRowIndices },
    outOfStockRowIndices: { value: outOfStockRowIndices }
  });

  return {
    sheetValues,
    rowCount: Math.max(sheetValues.length - 1, 0),
    vendorNames: [...matchedVendorNames].sort((left, right) => left.localeCompare(right)),
    highlightedRowCount: highlightedRowIndices.length
  };
}

export async function exportMasterPricelist({
  nodeEnv = process.env.NODE_ENV || "production",
  dryRun = false,
  skipGoogle = false,
  vendorNameMatcher = isGooglePricelistVendorName,
  spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID || "",
  tabName = process.env.GOOGLE_SHEETS_TAB_NAME || "prices"
} = {}) {
  const spreadsheetSummary = spreadsheetId
    ? `${spreadsheetId} (tab: ${tabName})`
    : "Not configured";

  const { sheetValues, rowCount, vendorNames, highlightedRowCount } = await buildSheetValues({ vendorNameMatcher });
  const vendorSummary = vendorNames.length
    ? vendorNames.join(", ")
    : (typeof vendorNameMatcher === "function" ? "No matching vendors" : "All vendors");
  const introductionValues = buildIntroductionValues({
    syncTimeUtc: new Date().toISOString(),
    environment: nodeEnv,
    spreadsheetSummary,
    vendorSummary
  });
  Object.defineProperty(introductionValues, "noteRowIndex", {
    value: INTRO_NOTE_ROW_INDEX,
    enumerable: false,
    configurable: false,
    writable: false
  });

  if (dryRun || skipGoogle) {
    return {
      mode: dryRun ? "dry-run" : "skip-google",
      nodeEnv,
      spreadsheetSummary,
      vendorNames,
      rowCount,
      highlightedRowCount,
      outOfStockRowCount: sheetValues.outOfStockRowIndices.length,
      sampleRows: sheetValues.slice(0, 6),
      simpleSampleRows: buildSimplePricelistValues(sheetValues, tabName).slice(0, 6)
    };
  }

  const { spreadsheetId: publishedSpreadsheetId } = await syncPricelistToGoogleSheet(sheetValues, introductionValues);
  const publishedAt = new Date();
  const summary = {
    mode: "google-sync",
    nodeEnv,
    spreadsheetId: publishedSpreadsheetId,
    spreadsheetSummary,
    vendorNames,
    rowCount,
    highlightedRowCount,
    outOfStockRowCount: sheetValues.outOfStockRowIndices.length,
    publishedAt: publishedAt.toISOString(),
    ...getPricelistPublishWeek(publishedAt)
  };
  await recordGoogleDrivePublish("pricelist", summary, publishedAt);
  return summary;
}

async function main() {
  const envFile = resolveFromRepoRoot(getArg("env-file") || ".env");
  const nodeEnv =
    getArg("node-env") ||
    (path.basename(envFile).match(/^\.env\.(.+)$/) || [])[1] ||
    process.env.NODE_ENV ||
    "production";
  const dryRun = hasFlag("dry-run");
  const skipGoogle = hasFlag("skip-google");

  dotenv.config({ path: envFile });

  const summary = await exportMasterPricelist({
    nodeEnv,
    dryRun,
    skipGoogle
  });

  if (dryRun || skipGoogle) {
    console.log(
      JSON.stringify(
        {
          ...summary,
          envFile
        },
        null,
        2
      )
    );
    return;
  }

  console.log(`Exported ${summary.rowCount} rows to Google Sheets. Highlighted ${summary.outOfStockRowCount} out-of-stock rows in orange.`);
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === __filename;

if (isDirectExecution) {
  main()
    .finally(async () => {
      // CLI runs own the pool; API imports must leave their shared pool open.
      await getPool().end();
    })
    .catch((error) => {
      console.error(error?.message || error);
      process.exitCode = 1;
    });
}
