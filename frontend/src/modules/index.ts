import type { ModuleKind } from '../api/types';
import { axialModule } from './axial';
import { beamModule } from './beam';
import { trussModule } from './truss';
import type { ModuleDef } from './types';

export const MODULES: Record<ModuleKind, ModuleDef> = {
  axial: axialModule,
  beam: beamModule,
  truss: trussModule,
};

export const MODULE_ORDER: ModuleKind[] = ['axial', 'beam', 'truss'];
