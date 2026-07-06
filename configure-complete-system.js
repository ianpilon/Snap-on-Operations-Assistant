require('dotenv').config();
const fs = require('fs');

// Backend URL the Vapi tools call. Defaults to the self-hosted mini; pass a
// different URL (e.g. an ngrok tunnel) as the first CLI arg for local dev.
const BACKEND_URL = process.argv[2] || 'https://snap-on-ops.voiceclaw.ca';

async function configureAssistant() {
  try {
    const systemPrompt = fs.readFileSync('./system-prompt.txt', 'utf8');

    const response = await fetch(`https://api.vapi.ai/assistant/${process.env.VAPI_ASSISTANT_ID}`, {
      method: 'PATCH',
      headers: {
        'Authorization': `Bearer ${process.env.VAPI_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        firstMessage: "Snap-on Operations Assistant. What do you need?",
        model: {
          provider: "openai",
          model: "gpt-4",
          temperature: 0.6,
          messages: [
            { role: "system", content: systemPrompt }
          ],
          tools: [
            {
              type: "function",
              async: false,
              function: {
                name: "lookup_tool",
                description: "Look up a tool in the truck's inventory by its Snap-on stock number or by a description. Returns whether it is on the truck, how many, where on the truck, the price in Canadian dollars, the warranty, and if it is out of stock the PDC reorder timing. Use whenever the operator asks about a tool, a stock number, an on-truck quantity, a price, a warranty, or whether something needs ordering.",
                parameters: {
                  type: "object",
                  properties: {
                    stock_number: {
                      type: "string",
                      description: "The Snap-on stock number if the operator gave one (e.g. FHLD80, 312SIMFMYA, CT9075)"
                    },
                    query: {
                      type: "string",
                      description: "A description of the tool if no stock number was given (e.g. 'metric combination wrench set', '1/2 inch cordless impact', 'dial torque wrench')"
                    }
                  },
                  required: []
                }
              },
              server: {
                url: `${BACKEND_URL}/lookup-tool`,
                timeoutSeconds: 30
              }
            },
            {
              type: "function",
              async: false,
              function: {
                name: "lookup_account",
                description: "Look up a customer account for a pre-stop briefing, by shop name or contact name. Returns the account status (current, behind, on hold, or new), balance owed, weekly payment, how many weeks past due, any open special orders, any warranty items ready to hand off, and the last-visit note. Use whenever the operator asks about a customer, a shop, a balance, whether someone is behind, or what is waiting for a customer.",
                parameters: {
                  type: "object",
                  properties: {
                    customer: {
                      type: "string",
                      description: "The shop name or contact name (e.g. 'Delgado's Auto Repair', 'Northside Fleet', 'Mike', 'Riverside')"
                    }
                  },
                  required: ["customer"]
                }
              },
              server: {
                url: `${BACKEND_URL}/search-customers`,
                timeoutSeconds: 30
              }
            },
            {
              type: "function",
              async: false,
              function: {
                name: "search_policies",
                description: "Search the franchise program policies: revolving accounts and collections, warranty and returns, ordering and weekly settlement, and Snap-on Credit financing. ALWAYS use this for any program, policy, or 'what do I do when' question rather than answering from general knowledge.",
                parameters: {
                  type: "object",
                  properties: {
                    query: {
                      type: "string",
                      description: "The policy question (e.g. 'customer three weeks behind', 'ratchet warranty', 'special order roll cab delivery time', 'RA or Snap-on Credit')"
                    }
                  },
                  required: ["query"]
                }
              },
              server: {
                url: `${BACKEND_URL}/search-policies`,
                timeoutSeconds: 30
              }
            }
          ]
        }
      })
    });

    const data = await response.json();

    if (!response.ok) {
      console.error('Failed to configure assistant');
      console.error('Status:', response.status);
      console.error('Error:', JSON.stringify(data, null, 2));
      return;
    }

    console.log('Snap-on Operations Assistant configured.');
    console.log('Backend:', BACKEND_URL);
    console.log('Tools wired: lookup_tool, lookup_account, search_policies');
  } catch (error) {
    console.error('Error:', error.message);
  }
}

configureAssistant();
