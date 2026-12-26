# Cloudflare Worker sources

`.github/workers/proxy.js` is the source for the existing `proxy.ps3-pro.workers.dev` Worker.

After updating this file, deploy the complete script to the existing Cloudflare Worker named `proxy` (Cloudflare Dashboard → Workers & Pages → proxy → Edit code → Deploy). GitHub Pages does not deploy this Worker, and no GitHub Actions workflow is used.

The existing generic download route remains compatible:

- `?url=<encoded URL>&name=<filename>`

The PS3 Vimm compatibility route is:

- `?vimm=<numeric Vimm item ID>&format=folder|iso&name=<safe base filename>`

The Worker retrieves the Vimm PS3 form, reads the selected media version and token, POSTs from the Worker to the official Vimm form endpoint, follows Vimm-owned redirects, and streams the archive with a download filename. It sends `alt=0` for JB Folder and `alt=1` for decrypted ISO. The downloaded asset is a 7z archive; the selected format is inside it.

No Vimm request should be submitted from the PS3 browser. The console only requests the compatibility Worker URL.
