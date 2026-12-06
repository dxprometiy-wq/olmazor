'use strict';

const express = require('express');
const cartService = require('../services/cart');
const { asyncHandler, badRequest } = require('../util');

const router = express.Router();

router.get('/', asyncHandler(async (req, res) => {
  const cart = await cartService.resolveCart(req, res);
  res.json(await cartService.loadCart(cart.id));
}));

router.post('/items', asyncHandler(async (req, res) => {
  const productId = Number(req.body.product_id);
  if (!productId) throw badRequest('product_id is required', 'PRODUCT_REQUIRED');
  const cart = await cartService.resolveCart(req, res);
  await cartService.addItem(cart.id, {
    productId,
    quantity: req.body.quantity,
    optionIds: Array.isArray(req.body.options) ? req.body.options : []
  });
  res.status(201).json(await cartService.loadCart(cart.id));
}));

router.patch('/items/:id', asyncHandler(async (req, res) => {
  const cart = await cartService.resolveCart(req, res);
  await cartService.updateItem(cart.id, req.params.id, req.body.quantity);
  res.json(await cartService.loadCart(cart.id));
}));

router.delete('/items/:id', asyncHandler(async (req, res) => {
  const cart = await cartService.resolveCart(req, res);
  await cartService.removeItem(cart.id, req.params.id);
  res.json(await cartService.loadCart(cart.id));
}));

router.delete('/', asyncHandler(async (req, res) => {
  const cart = await cartService.resolveCart(req, res);
  await cartService.clearCart(cart.id);
  res.json(await cartService.loadCart(cart.id));
}));

module.exports = router;
