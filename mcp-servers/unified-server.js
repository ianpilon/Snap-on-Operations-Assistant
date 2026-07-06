require('dotenv').config();
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json());

// Serve the dashboard UI (index.html at repo root) same-origin.
app.get('/', (req, res) => res.sendFile(path.join(__dirname, '..', 'index.html')));

// ============================================
// TRUCK INVENTORY (TOOL LOOKUP) FUNCTIONALITY
// ============================================

const INVENTORY_DB_PATH = path.join(__dirname, 'inventory-context/inventory-database.json');

function loadInventoryDB() {
  if (fs.existsSync(INVENTORY_DB_PATH)) {
    return JSON.parse(fs.readFileSync(INVENTORY_DB_PATH, 'utf8'));
  }
  return { tools: [] };
}

let inventoryDB = loadInventoryDB();

function normalizeStock(s) {
  return String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function findToolByStockNumber(stockNumber) {
  const target = normalizeStock(stockNumber);
  if (!target) return null;

  let tool = inventoryDB.tools.find(t => normalizeStock(t.stock_number) === target);
  if (tool) return tool;

  tool = inventoryDB.tools.find(t => normalizeStock(t.stock_number).endsWith(target));
  if (tool) return tool;

  return inventoryDB.tools.find(t => normalizeStock(t.stock_number).includes(target)) || null;
}

function searchToolsByName(query) {
  const q = String(query || '').toLowerCase();
  const keywords = q.split(' ').filter(w => w.length > 2);
  return inventoryDB.tools.map(t => {
    let score = 0;
    const hay = `${t.name} ${t.category}`.toLowerCase();
    keywords.forEach(k => { if (hay.includes(k)) score += 3; });
    return { t, score };
  }).filter(x => x.score > 0).sort((a, b) => b.score - a.score).map(x => x.t);
}

function money(n) {
  return '$' + Number(n).toLocaleString('en-CA', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function describeTool(t) {
  let line = `${t.stock_number}, ${t.name}. `;
  if (t.status === 'in_stock') {
    line += `In stock, ${t.on_truck_qty} on the truck at ${t.location_on_truck}. `;
  } else if (t.status === 'low_stock') {
    line += `Low stock, only ${t.on_truck_qty} left on the truck at ${t.location_on_truck}. `;
  } else {
    line += `Not on the truck right now. `;
    if (t.pdc_available && t.reorder_eta) line += `Available from the PDC, ${t.reorder_eta}. `;
  }
  line += `Price ${money(t.price_cad)} Canadian. Warranty: ${t.warranty}.`;
  if (t.notes) line += ` Note: ${t.notes}`;
  return line;
}

// Tool inventory lookup endpoint
app.post('/lookup-tool', (req, res) => {
  console.log('\n📥 Full request body:', JSON.stringify(req.body, null, 2));

  const toolCallId = req.body.message?.toolCallList?.[0]?.id;

  let stockNumber = req.body.stock_number
    || req.body.parameters?.stock_number
    || req.body.message?.toolCalls?.[0]?.function?.arguments?.stock_number
    || req.body.message?.toolCallList?.[0]?.function?.arguments?.stock_number;

  // Fall back to a free-text query (e.g. caller describes the tool by name)
  let query = req.body.query
    || req.body.parameters?.query
    || req.body.message?.toolCalls?.[0]?.function?.arguments?.query
    || req.body.message?.toolCallList?.[0]?.function?.arguments?.query;

  console.log(`\n🔧 Tool lookup: stock="${stockNumber}" query="${query}"`);
  console.log(`   Tool Call ID: ${toolCallId}`);

  if (!stockNumber && !query) {
    return res.status(400).json({
      results: [{
        toolCallId: toolCallId || 'unknown',
        result: 'Error: a stock number or a tool name is required'
      }]
    });
  }

  let tool = stockNumber ? findToolByStockNumber(stockNumber) : null;
  if (!tool && query) {
    const matches = searchToolsByName(query);
    if (matches.length) tool = matches[0];
  }

  if (!tool) {
    return res.json({
      results: [{
        toolCallId: toolCallId || 'unknown',
        result: `I couldn't find a tool matching "${stockNumber || query}" in the inventory.`
      }]
    });
  }

  console.log(`   ✅ Found: ${tool.stock_number} (${tool.status}, qty ${tool.on_truck_qty})`);

  res.json({
    results: [{
      toolCallId: toolCallId || 'unknown',
      result: describeTool(tool)
    }]
  });
});

// ============================================
// CUSTOMER ACCOUNTS (PRE-STOP BRIEFING) FUNCTIONALITY
// ============================================

const CUSTOMER_DB_PATH = path.join(__dirname, 'customer-context/customer-database.json');

function loadCustomerDB() {
  if (fs.existsSync(CUSTOMER_DB_PATH)) {
    return JSON.parse(fs.readFileSync(CUSTOMER_DB_PATH, 'utf8'));
  }
  return { customers: [] };
}

let customerDB = loadCustomerDB();

function searchCustomers(query) {
  const q = String(query || '').toLowerCase();
  const keywords = q.split(' ').filter(w => w.length > 2);

  return customerDB.customers.map(c => {
    let score = 0;
    const name = c.shop_name.toLowerCase();
    const contact = (c.contact || '').toLowerCase();

    if (name.includes(q) || contact.includes(q)) score += 20;
    keywords.forEach(k => {
      if (name.includes(k)) score += 6;
      if (contact.includes(k)) score += 6;
      if ((c.notes || '').toLowerCase().includes(k)) score += 2;
      if ((c.account_status || '').toLowerCase() === k) score += 4;
    });

    return { c, score };
  })
  .filter(x => x.score > 0)
  .sort((a, b) => b.score - a.score)
  .slice(0, 3)
  .map(x => x.c);
}

const ACCOUNT_PHRASE = {
  current: 'account is current',
  behind: 'account is BEHIND',
  hold: 'account is ON HOLD',
  new: 'is a new customer, cash only'
};

function describeCustomer(c) {
  let line = `${c.shop_name}, ${c.contact}. ${c.route_day} stop ${c.stop_number}. `;

  const phrase = ACCOUNT_PHRASE[c.account_status] || `status ${c.account_status}`;
  if (c.account_status === 'new') {
    line += `${phrase}. `;
  } else {
    line += `The ${phrase}. Balance ${money(c.balance_owed_cad)}, weekly payment ${money(c.weekly_payment_cad)}. `;
    if (c.weeks_past_due > 0) line += `${c.weeks_past_due} weeks past due. `;
  }

  if (c.warranty_ready && c.warranty_ready.length) {
    line += `Warranty ready to hand off: ${c.warranty_ready.join('; ')}. `;
  }
  if (c.open_orders && c.open_orders.length) {
    line += `Open orders: ${c.open_orders.join('; ')}. `;
  }
  if (c.last_visit_note) line += `Last visit: ${c.last_visit_note}`;
  return line.trim();
}

// Customer account lookup endpoint
app.post('/search-customers', (req, res) => {
  console.log('\n📥 Customer lookup request:', JSON.stringify(req.body, null, 2));

  const toolCallId = req.body.message?.toolCallList?.[0]?.id;
  let query = req.body.customer
    || req.body.query
    || req.body.parameters?.customer
    || req.body.parameters?.query
    || req.body.message?.toolCalls?.[0]?.function?.arguments?.customer
    || req.body.message?.toolCalls?.[0]?.function?.arguments?.query
    || req.body.message?.toolCallList?.[0]?.function?.arguments?.customer
    || req.body.message?.toolCallList?.[0]?.function?.arguments?.query;

  console.log(`\n🧾 Customer search: "${query}"`);
  console.log(`   Tool Call ID: ${toolCallId}`);

  if (!query) {
    return res.status(400).json({
      results: [{
        toolCallId: toolCallId || 'unknown',
        result: 'Error: a customer or shop name is required'
      }]
    });
  }

  const results = searchCustomers(query);

  if (results.length === 0) {
    return res.json({
      results: [{
        toolCallId: toolCallId || 'unknown',
        result: `I couldn't find a customer matching "${query}" on the route.`
      }]
    });
  }

  const resultText = results.map(describeCustomer).join(' | ');

  console.log(`   ✅ Found ${results.length} customer(s)`);

  res.json({
    results: [{
      toolCallId: toolCallId || 'unknown',
      result: resultText
    }]
  });
});

// ============================================
// PROGRAM POLICY SEARCH FUNCTIONALITY
// ============================================

const POLICY_DOCS_PATH = path.join(__dirname, 'policy-rag');
let documents = [];

function loadDocuments() {
  try {
    if (!fs.existsSync(POLICY_DOCS_PATH)) {
      console.log(`⚠️  Policy docs directory not found: ${POLICY_DOCS_PATH}`);
      return;
    }

    const files = fs.readdirSync(POLICY_DOCS_PATH);
    documents = [];

    files.forEach(file => {
      if (file.endsWith('.txt') || file.endsWith('.md')) {
        const content = fs.readFileSync(path.join(POLICY_DOCS_PATH, file), 'utf8');

        // Split on ## headers to create clean section boundaries
        const sections = content.split(/(?=##\s)/g).filter(section => section.trim().length > 0);

        sections.forEach((section, index) => {
          // Further split large sections on ### subheaders
          const subsections = section.split(/(?=###\s)/g).filter(sub => sub.trim().length > 0);

          subsections.forEach((subsection, subIndex) => {
            documents.push({
              id: `${file}-section-${index}-${subIndex}`,
              filename: file,
              content: subsection.trim()
            });
          });
        });
      }
    });

    console.log(`✅ Loaded ${documents.length} document chunks from ${files.length} files`);
  } catch (error) {
    console.error('Error loading documents:', error.message);
  }
}

function searchDocuments(query) {
  const queryLower = query.toLowerCase();
  const keywords = queryLower.split(' ').filter(word => word.length > 3);

  const results = documents.map(doc => {
    let score = 0;
    const contentLower = doc.content.toLowerCase();
    const firstLine = doc.content.split('\n')[0].toLowerCase();

    keywords.forEach(keyword => {
      const matches = (contentLower.match(new RegExp(keyword, 'g')) || []).length;
      score += matches;
      if (firstLine.includes(keyword)) score += 5;
      if (firstLine.startsWith('##') && firstLine.includes(keyword)) score += 10;
    });

    if (doc.content.length < 100) score = score * 0.5;

    return { ...doc, score };
  })
  .filter(doc => doc.score > 0)
  .sort((a, b) => b.score - a.score)
  .slice(0, 3);

  return results;
}

// Policy search endpoint
app.post('/search-policies', (req, res) => {
  console.log('\n📥 Full request body:', JSON.stringify(req.body, null, 2));

  const toolCallId = req.body.message?.toolCallList?.[0]?.id;

  let query = req.body.query
    || req.body.parameters?.query
    || req.body.message?.toolCalls?.[0]?.function?.arguments?.query
    || req.body.message?.toolCallList?.[0]?.function?.arguments?.query;

  console.log(`\n🔍 Policy search: "${query}"`);
  console.log(`   Tool Call ID: ${toolCallId}`);

  if (!query) {
    return res.status(400).json({
      results: [{
        toolCallId: toolCallId || 'unknown',
        result: 'Error: Query parameter is required'
      }]
    });
  }

  const results = searchDocuments(query);

  if (results.length === 0) {
    return res.json({
      results: [{
        toolCallId: toolCallId || 'unknown',
        result: 'I couldn\'t find anything on that in the program policies. Check your normal Snap-on channels for this one.'
      }]
    });
  }

  const combinedContent = results.map(r => r.content).join(' ');

  console.log(`   ✅ Found ${results.length} relevant sections`);

  res.json({
    results: [{
      toolCallId: toolCallId || 'unknown',
      result: combinedContent
    }]
  });
});

// ============================================
// UTILITY ENDPOINTS
// ============================================

app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    tools: inventoryDB.tools.length,
    customers: customerDB.customers.length,
    documents: documents.length,
    message: 'Snap-on Operations Assistant backend is running'
  });
});

// ============================================
// DATA BROWSER ENDPOINTS (read-only views of what the AI sees)
// ============================================

app.get('/data/tools', (req, res) => {
  res.json({ tools: inventoryDB.tools });
});

app.get('/data/customers', (req, res) => {
  res.json({ customers: customerDB.customers });
});

app.get('/data/policies', (req, res) => {
  const grouped = {};
  for (const doc of documents) {
    if (!grouped[doc.filename]) grouped[doc.filename] = [];
    grouped[doc.filename].push({ id: doc.id, content: doc.content });
  }
  const files = Object.entries(grouped).map(([filename, chunks]) => ({ filename, chunks }));
  res.json({ files, totalChunks: documents.length });
});

app.post('/reload', (req, res) => {
  inventoryDB = loadInventoryDB();
  customerDB = loadCustomerDB();
  loadDocuments();
  res.json({
    success: true,
    tools: inventoryDB.tools.length,
    customers: customerDB.customers.length,
    documents: documents.length,
    message: 'All data reloaded'
  });
});

// ============================================
// SERVER STARTUP
// ============================================

loadDocuments();

app.listen(port, () => {
  console.log('\n🚀 Snap-on Operations Assistant - Backend');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log(`📍 Server URL: http://localhost:${port}`);
  console.log('');
  console.log('📋 Available Endpoints:');
  console.log('  🔧 POST /lookup-tool      - Truck inventory / tool lookup');
  console.log('  🧾 POST /search-customers - Customer account / pre-stop briefing');
  console.log('  📚 POST /search-policies  - Program policy search');
  console.log('  💚 GET  /health           - Health check');
  console.log('  🔄 POST /reload           - Reload data');
  console.log('━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━');
  console.log('');
  console.log('📊 Data Loaded:');
  console.log(`  Tools: ${inventoryDB.tools.length}`);
  console.log(`  Customers: ${customerDB.customers.length}`);
  console.log(`  Document chunks: ${documents.length}`);
  console.log('');
  console.log('🎉 Ready for Vapi integration!\n');
});
