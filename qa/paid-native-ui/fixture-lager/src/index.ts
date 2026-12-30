import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { onCall, onRequest, HttpsError } from "firebase-functions/v2/https";
import { createPosInventoryEndpoint } from "./callable/posInventoryEndpoint";
import { createInventoryProjectionEndpoint } from "./callable/inventoryProjectionEndpoint";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { nativeReceivingContextHandler, nativeReceiveInvoiceHandler, nativeReceiptOriginalHandler } from "./callable/nativeReceiving";
import { writeNativeOriginal } from "./services/nativeOriginalTransport";
import { attestReceiptInvoiceHandler, queuePostedReceiptHandler, dispatchReceiptAccounting } from "./services/receiptAccounting.service";
import { ingestUrl, readScopedInvoiceDocument, sendReceiptToAccounting } from "./services/receiptAccountingTransport";
import {
  createInitialCompanyHandler,
  getCompanyContextHandler,
  listMyCompaniesHandler,
} from "./callable/company";
import { healthCheckCorsOrigins, healthCheckHandler } from "./callable/health";
import { adjustInventoryHandler } from "./callable/inventory";
import {
  archiveItemHandler,
  archiveSupplierHandler,
  createItemHandler,
  createSupplierHandler,
  restoreItemHandler,
  updateItemHandler,
  updateSupplierHandler,
} from "./callable/masterdata";
import {
  addReceiptLineHandler,
  cancelReceiptHandler,
  createReceiptDraftHandler,
  postReceiptHandler,
  removeReceiptLineHandler,
  updateReceiptDraftHandler,
} from "./callable/receipts";
import {
  getInventoryByLocationHandler,
  getInventoryItemHandler,
  getInventoryMovementsHandler,
  getLowStockReportHandler,
  getReceivingReportHandler,
  getWasteReportHandler,
} from "./callable/reports";
import {
  addStockCountLineHandler,
  cancelStockCountHandler,
  createStockCountHandler,
  postStockCountHandler,
  removeStockCountLineHandler,
  updateStockCountHandler,
} from "./callable/stockCounts";
import {
  addWasteLineHandler,
  cancelWasteHandler,
  createWasteDraftHandler,
  postWasteHandler,
  removeWasteLineHandler,
  updateWasteDraftHandler,
} from "./callable/waste";

initializeApp();

const db = getFirestore();
const browserCallableOptions = {
  invoker: "public" as const,
  region: "us-central1",
};

export const healthCheck = onCall(
  {
    ...browserCallableOptions,
    cors: healthCheckCorsOrigins,
  },
  () => healthCheckHandler(),
);

export const getCompanyContext = onCall(browserCallableOptions, (request) => getCompanyContextHandler(db, request));

export const listMyCompanies = onCall(browserCallableOptions, (request) => listMyCompaniesHandler(db, request));

export const createInitialCompany = onCall(
  browserCallableOptions,
  (request) => createInitialCompanyHandler(db, request),
);

export const createItem = onCall(browserCallableOptions, (request) => createItemHandler(db, request));

export const updateItem = onCall(browserCallableOptions, (request) => updateItemHandler(db, request));

export const archiveItem = onCall(browserCallableOptions, (request) => archiveItemHandler(db, request));

export const restoreItem = onCall(browserCallableOptions, (request) => restoreItemHandler(db, request));

export const createSupplier = onCall(browserCallableOptions, (request) => createSupplierHandler(db, request));

export const updateSupplier = onCall(browserCallableOptions, (request) => updateSupplierHandler(db, request));

export const archiveSupplier = onCall(browserCallableOptions, (request) => archiveSupplierHandler(db, request));

export const adjustInventory = onCall(browserCallableOptions, (request) => adjustInventoryHandler(db, request));

export const createReceiptDraft = onCall(browserCallableOptions, (request) => createReceiptDraftHandler(db, request));

export const updateReceiptDraft = onCall(browserCallableOptions, (request) => updateReceiptDraftHandler(db, request));

export const addReceiptLine = onCall(browserCallableOptions, (request) => addReceiptLineHandler(db, request));

export const removeReceiptLine = onCall(browserCallableOptions, (request) => removeReceiptLineHandler(db, request));

export const postReceipt = onCall(browserCallableOptions, (request) => postReceiptHandler(db, request));

export const cancelReceipt = onCall(browserCallableOptions, (request) => cancelReceiptHandler(db, request));

export const createStockCount = onCall(browserCallableOptions, (request) => createStockCountHandler(db, request));

export const updateStockCount = onCall(browserCallableOptions, (request) => updateStockCountHandler(db, request));

export const addStockCountLine = onCall(browserCallableOptions, (request) => addStockCountLineHandler(db, request));

export const removeStockCountLine = onCall(
  browserCallableOptions,
  (request) => removeStockCountLineHandler(db, request),
);

export const postStockCount = onCall(browserCallableOptions, (request) => postStockCountHandler(db, request));

export const cancelStockCount = onCall(browserCallableOptions, (request) => cancelStockCountHandler(db, request));

export const createWasteDraft = onCall(browserCallableOptions, (request) => createWasteDraftHandler(db, request));

export const updateWasteDraft = onCall(browserCallableOptions, (request) => updateWasteDraftHandler(db, request));

export const addWasteLine = onCall(browserCallableOptions, (request) => addWasteLineHandler(db, request));

export const removeWasteLine = onCall(browserCallableOptions, (request) => removeWasteLineHandler(db, request));

export const postWaste = onCall(browserCallableOptions, (request) => postWasteHandler(db, request));

export const cancelWaste = onCall(browserCallableOptions, (request) => cancelWasteHandler(db, request));

export const getInventoryByLocation = onCall(
  browserCallableOptions,
  (request) => getInventoryByLocationHandler(db, request),
);

export const getInventoryItem = onCall(browserCallableOptions, (request) => getInventoryItemHandler(db, request));

export const getInventoryMovements = onCall(
  browserCallableOptions,
  (request) => getInventoryMovementsHandler(db, request),
);

export const getLowStockReport = onCall(browserCallableOptions, (request) => getLowStockReportHandler(db, request));

export const getWasteReport = onCall(browserCallableOptions, (request) => getWasteReportHandler(db, request));

export const getReceivingReport = onCall(browserCallableOptions, (request) => getReceivingReportHandler(db, request));

// Backend-only bridge. No deployment/IAM or endpoint configuration in this candidate.
export const attestReceiptAccountingInvoice = onCall(browserCallableOptions, request => attestReceiptInvoiceHandler(db, request, readScopedInvoiceDocument));
export const queueReceiptAccounting = onCall(browserCallableOptions, request => queuePostedReceiptHandler(db, request));
const deliveryDeps = { readDocument: readScopedInvoiceDocument, send: sendReceiptToAccounting };
export const deliverInventoryAccountingOutbox = onDocumentCreated({document:"inventoryAccountingOutbox/{eventId}", region:"us-central1",retry:true}, async event => {
  if(!ingestUrl())return; // preserve pending outbox, no network/charges if not configured
  try{await dispatchReceiptAccounting(db,event.params.eventId,deliveryDeps);}
  catch(e){if(e instanceof HttpsError&&["permission-denied","failed-precondition"].includes(e.code))return;throw e;}
});
export const retryInventoryAccountingOutbox = onRequest({region:"us-central1",invoker:"private",timeoutSeconds:120},async (req,res)=>{
  if(req.method!=="POST"){res.status(405).end();return;}
  if(!ingestUrl()){res.status(503).json({accepted:false,code:"NOT_CONFIGURED"});return;}
  try{const r=await dispatchReceiptAccounting(db,req.body?.eventId,deliveryDeps);res.status(200).json(r);}
  catch{res.status(409).json({accepted:false,code:"DELIVERY_NOT_CONFIRMED"});}
});

// Private paid native receipt / inventory projection endpoints; explicit scoped grants only.
export const ingestPosKitchenConsumptionV1 = createPosInventoryEndpoint(db);
export const getPaidInventoryCostProjectionV1 = createInventoryProjectionEndpoint(db);

export const getPaidNativeReceivingContextV1 = onCall(browserCallableOptions,request=>nativeReceivingContextHandler(db,request));
export const receivePaidNativeInvoiceV1 = onCall({...browserCallableOptions,timeoutSeconds:120,memory:"512MiB"},request=>nativeReceiveInvoiceHandler(db,request,{writeOriginal:writeNativeOriginal,readDocument:readScopedInvoiceDocument}));

export const getPaidNativeReceiptOriginalV1 = onCall({...browserCallableOptions,timeoutSeconds:60,memory:"256MiB"},request=>nativeReceiptOriginalHandler(db,request,readScopedInvoiceDocument));
