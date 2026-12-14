"use strict";

const { createHash } = require("node:crypto");

module.exports = async function syntheticSha256(bytes) {
  return createHash("sha256").update(Buffer.from(bytes)).digest("hex");
};
