// MARK: - Template: copy to contract.config.mjs and fill in the project's values
//
// Everything project-specific lives here; the other scripts are identical in every project.
// contract-config.mjs validates the file and prints what is wrong. Delete the options you do not need.
export default {
  // Product name: the header eyebrow (upper-cased) and the Postman collection title.
  name: 'My Product Admin',
  // Optional. File name of the Postman download and the screenshot temp folder (default: name in kebab-case).
  fileBase: 'my-product-admin',

  // Optional. Where the files live, relative to the repository root (these are the defaults).
  paths: {
    contract: 'docs/api-contract.md',
    html: 'docs/api-contract.html',
    screens: 'docs/assets/screens',
    icon: 'docs/assets/app-icon.png',
  },

  // The backends the web calls. Exactly one has no `groups`: it serves every endpoint group not
  // claimed by another service. A service that owns endpoint groups lists their letters in `groups`.
  services: [
    {
      key: 'main', // letters and digits; names the Base URL field and the Postman variables
      label: 'Main API', // shown next to its Base URL field
      baseUrl: 'https://staging.example.com/api', // default host in curl and the Postman collection
      swagger: 'temps/api-swagger.json', // optional; without it the Swagger check skips this service
    },
    // A second backend (delete if there is none):
    // {
    //   key: 'chat',
    //   label: 'Chat service',
    //   baseUrl: 'https://staging.example.com/chat',
    //   swagger: 'temps/api-swagger-chat.json',
    //   groups: ['V'], // endpoint IDs V1, V2, ... belong to this service
    //   pathRewrite: { from: '^/v1/', to: '/api/' }, // optional: contract path -> real request path
    //   baseVariable: 'chat_base_url', // optional Postman variable names (defaults are derived from key)
    //   tokenVariable: 'chat_token',
    // },
  ],

  // Endpoint IDs sent without an Authorization header (login, refresh, ...).
  publicEndpoints: [],

  // Screenshot capture (optional; only used by capture-screens/).
  capture: {
    appUrl: 'http://127.0.0.1:5173', // dev server including its base path; keep the 127.0.0.1 host
    tokenPrefix: 'demo-token', // the mock backend accepts `<prefix>-<role>` as a token
    localStorage: {}, // keys the app needs in localStorage to treat the seeded token as a login
  },
}
