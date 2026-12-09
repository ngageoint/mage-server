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
});
