import { ComponentFixture, TestBed, waitForAsync } from '@angular/core/testing';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { FieldDialogComponent, FieldDialogData } from './field-dialog.component';

describe('FieldDialogComponent', () => {
  let component: FieldDialogComponent;
  let fixture: ComponentFixture<FieldDialogComponent>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<FieldDialogComponent>>;

  function configureWith(data: FieldDialogData) {
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);

    TestBed.configureTestingModule({
      imports: [FieldDialogComponent],
      schemas: [NO_ERRORS_SCHEMA],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data }
      ]
    });

    fixture = TestBed.createComponent(FieldDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  const fieldTypes = [
    { name: 'textfield', title: 'Text Field' },
    { name: 'dropdown', title: 'Dropdown' }
  ];

  describe('creating a new field', () => {

    beforeEach(waitForAsync(() => {
      configureWith({ fieldTypes, attachmentAllowedTypes: [] });
    }));

    it('leaves maxRecent undefined so recent choices are off by default', () => {
      expect(component.field.maxRecent).toBeUndefined();
    });

    it('keeps only the title when the type changes', () => {
      component.field = {
        type: 'numberfield', title: 'Speed', required: true, multiselect: true, min: 10, max: 20, value: 15,
        maxRecent: 3, choices: [{ id: 1, title: 'red', value: 0 }], allowedAttachmentTypes: ['image']
      };

      component.onFieldTypeChange('textfield');
      component.onSave();

      expect(dialogRef.close).toHaveBeenCalledOnceWith({
        type: 'textfield', title: 'Speed', required: false, multiselect: false, choices: []
      });
    });

    it('starts with no allowed attachment types when the type changes to attachment', () => {
      component.onFieldTypeChange('attachment');

      expect(component.field.allowedAttachmentTypes).toEqual([]);
    });
  });

  describe('editing an existing dropdown field', () => {

    beforeEach(waitForAsync(() => {
      configureWith({
        fieldTypes,
        attachmentAllowedTypes: [],
        editMode: true,
        existingField: {
          id: 1,
          name: 'field1',
          title: 'Field 1',
          type: 'dropdown',
          required: false,
          maxRecent: 3,
          choices: [{ id: 1, title: 'red', value: 0 }, { id: 2, title: 'blue', value: 1 }]
        }
      });
    }));

    it('preserves the existing maxRecent value', () => {
      expect(component.field.maxRecent).toEqual(3);
    });

    it('does not mutate the original existingField data', () => {
      component.field.maxRecent = 10;

      expect(component.data.existingField.maxRecent).toEqual(3);
    });
  });

  describe('editing an existing field with no maxRecent saved yet', () => {

    beforeEach(waitForAsync(() => {
      configureWith({
        fieldTypes,
        attachmentAllowedTypes: [],
        editMode: true,
        existingField: {
          id: 1,
          name: 'field1',
          title: 'Field 1',
          type: 'dropdown',
          required: false,
          choices: []
        }
      });
    }));

    it('leaves maxRecent undefined rather than inventing a default', () => {
      expect(component.field.maxRecent).toBeUndefined();
    });
  });

  describe('deleting an option that is the single select default', () => {

    beforeEach(waitForAsync(() => {
      configureWith({
        fieldTypes,
        attachmentAllowedTypes: [],
        editMode: true,
        existingField: {
          id: 1,
          name: 'field1',
          title: 'Field 1',
          type: 'dropdown',
          required: false,
          value: 'FOUO',
          choices: [{ id: 1, title: 'LES', value: 0 }, { id: 2, title: 'FOUO', value: 1 }]
        }
      });
    }));

    it('clears the default', () => {
      component.deleteOption(component.field.choices!.find(c => c.title === 'FOUO'));

      expect(component.field.value).toBeNull();
    });

    it('keeps the default when a different option is deleted', () => {
      component.deleteOption(component.field.choices!.find(c => c.title === 'LES'));

      expect(component.field.value).toBe('FOUO');
    });
  });

  describe('deleting an option that is one of the multiselect defaults', () => {

    beforeEach(waitForAsync(() => {
      configureWith({
        fieldTypes,
        attachmentAllowedTypes: [],
        editMode: true,
        existingField: {
          id: 1,
          name: 'field1',
          title: 'Field 1',
          type: 'multiselectdropdown',
          required: false,
          value: ['LES', 'FOUO'],
          choices: [{ id: 1, title: 'LES', value: 0 }, { id: 2, title: 'FOUO', value: 1 }]
        }
      });
    }));

    it('removes only that title from the defaults', () => {
      component.deleteOption(component.field.choices!.find(c => c.title === 'FOUO'));

      expect(component.field.value).toEqual(['LES']);
    });
  });

  describe('sorting field options', () => {

    beforeEach(waitForAsync(() => {
      configureWith({
        fieldTypes,
        attachmentAllowedTypes: [],
        editMode: true,
        existingField: {
          id: 1,
          name: 'field1',
          title: 'Field 1',
          type: 'dropdown',
          required: false,
          choices: [
            { id: 1, title: 'LES', value: 0 },
            { id: 2, title: 'fouo', value: 1 },
            { id: 3, title: 'Bravo', value: 2 }
          ]
        }
      });
    }));

    it('sorts choices by title ignoring case', () => {
      component.sortOptionsAlphabetically();

      expect(component.field.choices!.map(c => c.title)).toEqual(['Bravo', 'fouo', 'LES']);
    });

    it('sorts numbers within titles by numeric value', () => {
      component.field.choices = [
        { id: 1, title: 'Item 10', value: 0 },
        { id: 2, title: 'Item 2', value: 1 },
        { id: 3, title: 'Item 1', value: 2 }
      ];

      component.sortOptionsAlphabetically();

      expect(component.field.choices.map(c => c.title)).toEqual(['Item 1', 'Item 2', 'Item 10']);
    });

    it('sorts a choice without a title first instead of throwing', () => {
      component.field.choices = [
        { id: 1, title: 'Bravo', value: 0 },
        { id: 2, title: null, value: 1 },
        { id: 3, title: 'Alpha', value: 2 }
      ];

      component.sortOptionsAlphabetically();

      expect(component.field.choices.map(c => c.id)).toEqual([2, 3, 1]);
    });

    it('keeps choice ids and renumbers values in the new order', () => {
      component.sortOptionsAlphabetically();

      expect(component.field.choices!.map(c => c.id)).toEqual([3, 2, 1]);
      expect(component.field.choices!.map(c => c.value)).toEqual([0, 1, 2]);
    });
  });

  describe('maximum length', () => {

    const maxLengthInput = () => fixture.nativeElement.querySelector('input[name="fieldMaxLength"]');

    function configureFieldOfType(type: string, max?: number) {
      configureWith({
        fieldTypes,
        attachmentAllowedTypes: [],
        editMode: true,
        existingField: { id: 1, name: 'field1', title: 'Field 1', type, required: false, max }
      });
    }

    it('is offered for text fields and text areas', () => {
      configureFieldOfType('textfield');
      expect(maxLengthInput()).not.toBeNull();

      component.field.type = 'textarea';
      fixture.componentRef.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      expect(maxLengthInput()).not.toBeNull();
    });

    it('is not offered for other types', () => {
      configureFieldOfType('dropdown');
      expect(maxLengthInput()).toBeNull();
    });

    it('saves the entered limit', () => {
      configureFieldOfType('textfield');

      maxLengthInput().value = '4000';
      maxLengthInput().dispatchEvent(new Event('input'));
      component.onSave();

      expect(dialogRef.close).toHaveBeenCalledWith(jasmine.objectContaining({ max: 4000 }));
    });

    it('allows no limit', () => {
      configureFieldOfType('textfield', 100);
      component.field.max = null;
      expect(component.canSave()).toBeTrue();
    });

    ['textfield', 'textarea'].forEach(type => {
      it(`rejects a ${type} default longer than the limit, even when only the limit changed`, () => {
        configureFieldOfType(type);
        component.field.value = 'too long';
        maxLengthInput().value = '5';
        maxLengthInput().dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(component.canSave()).toBeFalse();
        expect(fixture.nativeElement.querySelector('mat-error')?.innerText.trim()).toBe('Default is longer than the maximum length.');

        maxLengthInput().value = '8';
        maxLengthInput().dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(component.canSave()).toBeTrue();
        expect(fixture.nativeElement.querySelector('mat-error')).toBeNull();
      });
    });

    it('rejects limits that are not positive whole numbers', () => {
      configureFieldOfType('textfield');
      [0, -1, 10.5].forEach(max => {
        component.field.max = max;
        expect(component.canSave()).withContext(`${max}`).toBeFalse();
      });
    });
  });
});
