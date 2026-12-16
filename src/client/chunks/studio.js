/* Named facade for the studio chunk. Its basename fixes the emitted chunk name
   (`client.studio.js`), which the boot loader requests via require.async. */
export { createStudio } from '../app.js'
