'use strict';

const { syncBrand } = require('./syncBrand');

module.exports = async function prepareBrandForJest() {
  syncBrand();
};
