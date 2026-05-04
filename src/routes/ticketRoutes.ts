import { Router } from 'express';
import {
  submitTicket,
  getTicketByIdHandler,
  listTicketsHandler,
} from '../controllers/ticketController.ts';

const router = Router();

router.post('/', submitTicket);
router.get('/', listTicketsHandler);
router.get('/:id', getTicketByIdHandler);

export default router;
